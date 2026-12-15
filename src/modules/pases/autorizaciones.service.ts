import {
  BadRequestException,
  ConflictException,
  HttpStatus,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { html, Mailer } from '@nestjs/mail';
import { ConflictoDeRegistro, conflicto } from '../../common/conflicto.js';
import { horaLocal, hoyLocal, sumarDias } from '../../common/fecha-local.js';
import { Reloj } from '../../common/reloj.js';
import type { Env } from '../../config/env.validation.js';
import { AuditoriaService } from '../auditoria/auditoria.service.js';
import { fechaLegible } from '../grupos/cambios-hora.service.js';
import { HoraSalidaService } from '../grupos/hora-salida.service.js';
import { RestriccionesPort } from '../restricciones/restricciones.port.js';
import type { UsuarioAutenticado } from '../usuarios/usuario.types.js';
import {
  AutorizacionesRepository,
  type AutorizacionGuardada,
} from './autorizaciones.repository.js';
import { CodigoPaseService } from './codigo-pase.service.js';
import type { RegistrarAutorizacionDto } from './dto/autorizacion.dto.js';
import type {
  Adulto,
  Autorizacion,
  Cargo,
  EstudianteDelPase,
  PaseDeTercero,
  Ventana,
} from './pase.types.js';
import { PasesRepository } from './pases.repository.js';
import { PasesService } from './pases.service.js';
import { aTiempo } from './vigencia.js';

const NO_ENCONTRADA = 'Esa autorización no existe';

/** HU05-E5: el motivo concreto; `codigo` le dice al front qué camino ofrecer. */
function rechazo(
  codigo: 'FUERA_DE_VENTANA' | 'FUERA_DE_PLAZO' | 'SIN_CLASE' | 'RESTRICCION',
  campo: string,
  message: string,
): BadRequestException {
  return new BadRequestException({
    statusCode: HttpStatus.BAD_REQUEST,
    message,
    campo,
    codigo,
  });
}

/** A quién se avisó, para decirlo en la confirmación (HU05-E1). */
export interface ResultadoConAviso {
  autorizacion: Autorizacion;
  docente: { nombre: string; avisada: boolean } | null;
}

/**
 * HU05: el acudiente titular autoriza a un tercero para un día. La ventana
 * —de 7 días a 2 horas antes— es configurable (D-06).
 */
@Injectable()
export class AutorizacionesService {
  private readonly logger = new Logger(AutorizacionesService.name);
  private readonly dias: number;
  private readonly horasAntes: number;

  constructor(
    private readonly autorizaciones: AutorizacionesRepository,
    private readonly pasesRepo: PasesRepository,
    private readonly pases: PasesService,
    private readonly horas: HoraSalidaService,
    private readonly restricciones: RestriccionesPort,
    private readonly codigos: CodigoPaseService,
    private readonly auditoria: AuditoriaService,
    private readonly mailer: Mailer,
    private readonly reloj: Reloj,
    config: ConfigService<Env, true>,
  ) {
    this.dias = config.get('AUTORIZACION_DIAS', { infer: true });
    this.horasAntes = config.get('AUTORIZACION_HORAS_ANTES', { infer: true });
  }

  /** HU05-E2: qué días se pueden elegir, decididos por el servidor. */
  async ventana(
    estudianteUuid: string,
    actor: UsuarioAutenticado,
  ): Promise<Ventana> {
    const cargo = await this.cargo(estudianteUuid, actor);
    const ahora = this.reloj.ahora();
    const hoy = hoyLocal(ahora);
    const fechas = Array.from({ length: this.dias + 1 }, (_, i) =>
      sumarDias(hoy, i),
    );
    const horas = cargo.grupoId
      ? await this.horas.efectivas(cargo.grupoId, fechas)
      : fechas.map((fecha) => ({ fecha, hora: null }));
    return {
      dias: this.dias,
      horasAntes: this.horasAntes,
      fechas: horas.map(({ fecha, hora }) => {
        const motivo = !hora
          ? 'SIN_CLASE'
          : aTiempo(fecha, hora, hoy, horaLocal(ahora), this.horasAntes)
            ? null
            : 'FUERA_DE_PLAZO';
        return { fecha, horaSalida: hora, disponible: !motivo, motivo };
      }),
    };
  }

  /**
   * HU05-E1: registra la autorización con su pase temporal y avisa a la
   * docente. HU05-E5: rechaza con el motivo concreto.
   */
  async registrar(
    dto: RegistrarAutorizacionDto,
    actor: UsuarioAutenticado,
    ip?: string,
  ): Promise<ResultadoConAviso> {
    const cargo = await this.cargo(dto.estudianteUuid, actor);
    await this.exigirPlazo(cargo, dto.fecha);
    await this.exigirSinRestriccion(cargo, dto.numeroDocumento);

    let creada: { uuid: string; paseUuid: string };
    try {
      creada = await this.autorizaciones.registrar(cargo, dto);
    } catch (error) {
      if (error instanceof ConflictoDeRegistro) {
        throw conflicto(error.campo, error.message);
      }
      throw error;
    }
    const comun = {
      usuarioId: cargo.acudienteId,
      rol: actor.rol,
      ip,
    };
    await this.auditoria.registrar({
      ...comun,
      accion: 'AUTORIZACION_TERCERO_REGISTRADA',
      entidad: 'autorizacion_tercero',
      entidadId: creada.uuid,
      detalle: {
        estudiante: cargo.estudiante.uuid,
        fecha: dto.fecha,
        parentesco: dto.parentesco,
      },
    });
    await this.auditoria.registrar({
      ...comun,
      accion: 'PASE_GENERADO',
      entidad: 'pase',
      entidadId: creada.paseUuid,
      detalle: {
        tipo: 'TERCERO',
        estudiante: cargo.estudiante.uuid,
        jornada: dto.fecha,
      },
    });
    const autorizacion = await this.existente(creada.uuid, actor);
    return {
      autorizacion: await this.visible(autorizacion),
      docente: await this.avisar('registrada', autorizacion, cargo.acudiente),
    };
  }

  /** HU05-E7: las autorizaciones del titular, con su estado. */
  async mias(actor: UsuarioAutenticado): Promise<Autorizacion[]> {
    const filas = await this.autorizaciones.deTitular(actor.uuid);
    return Promise.all(filas.map((f) => this.visible(f)));
  }

  /** HU05-E4: el pase temporal; sin código si ya no sirve. */
  async pase(uuid: string, actor: UsuarioAutenticado): Promise<PaseDeTercero> {
    const guardada = await this.existente(uuid, actor);
    const autorizacion = await this.visible(guardada);
    let sirve = autorizacion.estado === 'VIGENTE';
    if (sirve) {
      const bloqueados = await this.restricciones.bloqueados(
        guardada.tercero.numeroDocumento,
        [guardada.estudianteId],
      );
      sirve = !bloqueados.has(guardada.estudianteId);
    }
    return {
      ...autorizacion,
      vigencia: await this.pases.vigencia(guardada.grupoId, guardada.fecha),
      codigo: sirve ? this.codigos.para(guardada.paseUuid) : null,
    };
  }

  /** HU05-E7: cancela una no usada, revoca su pase y avisa a la docente. */
  async cancelar(
    uuid: string,
    actor: UsuarioAutenticado,
    ip?: string,
  ): Promise<ResultadoConAviso> {
    const guardada = await this.existente(uuid, actor);
    const { estado } = await this.visible(guardada);
    if (
      estado !== 'VIGENTE' ||
      !(await this.autorizaciones.cancelar(uuid, this.reloj.ahora()))
    ) {
      throw new ConflictException(
        estado === 'CANCELADA'
          ? 'Esta autorización ya estaba cancelada'
          : estado === 'VENCIDA'
            ? 'Esta autorización ya venció'
            : 'Esta autorización ya se usó y no se puede cancelar',
      );
    }
    await this.auditoria.registrar({
      accion: 'AUTORIZACION_TERCERO_CANCELADA',
      usuarioId: await this.pasesRepo.idDeCuenta(actor.uuid),
      rol: actor.rol,
      entidad: 'autorizacion_tercero',
      entidadId: uuid,
      detalle: { estudiante: guardada.estudiante.uuid, fecha: guardada.fecha },
      ip,
    });
    return {
      autorizacion: { ...(await this.visible(guardada)), estado: 'CANCELADA' },
      docente: await this.avisar('cancelada', guardada),
    };
  }

  /** RN-S26: solo el titular, y solo de sus estudiantes activos. */
  private async cargo(
    estudianteUuid: string,
    actor: UsuarioAutenticado,
  ): Promise<Cargo> {
    const cargos = await this.pasesRepo.cargosDe({ uuid: actor.uuid });
    const cargo = cargos.find((c) => c.estudiante.uuid === estudianteUuid);
    if (!cargo) {
      throw new NotFoundException('Ese estudiante no está a tu cargo');
    }
    return cargo;
  }

  private async exigirPlazo(cargo: Cargo, fecha: string): Promise<void> {
    const ahora = this.reloj.ahora();
    const hoy = hoyLocal(ahora);
    if (fecha < hoy) {
      throw rechazo(
        'FUERA_DE_VENTANA',
        'fecha',
        `Esa fecha ya pasó. Elige una fecha dentro de los próximos ${this.dias} días`,
      );
    }
    if (fecha > sumarDias(hoy, this.dias)) {
      throw rechazo(
        'FUERA_DE_VENTANA',
        'fecha',
        `Elige una fecha dentro de los próximos ${this.dias} días`,
      );
    }
    const hora = cargo.grupoId
      ? (await this.horas.efectiva(cargo.grupoId, fecha)).hora
      : null;
    if (!hora) {
      throw rechazo('SIN_CLASE', 'fecha', 'Ese día el grupo no tiene clase');
    }
    if (!aTiempo(fecha, hora, hoy, horaLocal(ahora), this.horasAntes)) {
      throw rechazo(
        'FUERA_DE_PLAZO',
        'fecha',
        `Faltan menos de ${this.horasAntes} horas para la salida. Este caso se tramita como excepción ante coordinación`,
      );
    }
  }

  /** Ni el tercero ni quien lo autoriza pueden tener una restricción activa. */
  private async exigirSinRestriccion(
    cargo: Cargo,
    documentoTercero: string,
  ): Promise<void> {
    const [tercero, titular] = await Promise.all(
      [documentoTercero, cargo.acudiente.numeroDocumento].map((documento) =>
        this.restricciones.bloqueados(documento, [cargo.estudianteId]),
      ),
    );
    if (tercero.has(cargo.estudianteId)) {
      throw rechazo(
        'RESTRICCION',
        'numeroDocumento',
        'Esta persona no puede recoger al menor. Comunícate con coordinación',
      );
    }
    if (titular.has(cargo.estudianteId)) {
      throw rechazo(
        'RESTRICCION',
        '',
        'No puedes registrar esta autorización. Comunícate con coordinación',
      );
    }
  }

  private async existente(
    uuid: string,
    actor: UsuarioAutenticado,
  ): Promise<AutorizacionGuardada> {
    const guardada = await this.autorizaciones.buscar(uuid, actor.uuid);
    if (!guardada) {
      throw new NotFoundException(NO_ENCONTRADA);
    }
    return guardada;
  }

  /** «Vencida» se calcula: su día pasó, o pasó la hora de hoy. */
  private async visible(a: AutorizacionGuardada): Promise<Autorizacion> {
    const hoy = hoyLocal(this.reloj.ahora());
    let estado: Autorizacion['estado'] = a.estado;
    if (estado === 'VIGENTE' && a.fecha < hoy) {
      estado = 'VENCIDA';
    } else if (estado === 'VIGENTE' && a.fecha === hoy) {
      const vigencia = await this.pases.vigencia(a.grupoId, hoy);
      estado = vigencia && this.pases.enHora(vigencia) ? 'VIGENTE' : 'VENCIDA';
    }
    return {
      uuid: a.uuid,
      fecha: a.fecha,
      estado,
      tercero: a.tercero,
      estudiante: a.estudiante,
      usadaEn: a.usadaEn?.toISOString() ?? null,
    };
  }

  /**
   * HU05-E1, E7: el aviso a la docente, por correo mientras D-11 no decida el
   * canal. Un correo que no sale no deshace la autorización. No lleva el
   * documento del tercero: ese lo muestra la portería al validar.
   */
  private async avisar(
    que: 'registrada' | 'cancelada',
    a: {
      fecha: string;
      estudianteId: string;
      estudiante: EstudianteDelPase;
      tercero: Adulto;
    },
    titular?: Adulto,
  ): Promise<ResultadoConAviso['docente']> {
    const docente = await this.autorizaciones.docenteDe(a.estudianteId);
    if (!docente) {
      return null;
    }
    if (!docente.correo) {
      return { nombre: docente.nombre, avisada: false };
    }
    const menor = `${a.estudiante.nombres} ${a.estudiante.apellidos}`;
    const tercero = `${a.tercero.nombres} ${a.tercero.apellidos}`;
    const dia = fechaLegible(a.fecha);
    try {
      await this.mailer.send({
        to: docente.correo,
        subject:
          que === 'registrada'
            ? `Un tercero recogerá a ${menor} el ${dia}`
            : `Se canceló la autorización de ${tercero} para el ${dia}`,
        html:
          que === 'registrada'
            ? html`
                <p>
                  ${titular ? `${titular.nombres} ${titular.apellidos}` : 'El acudiente titular'}
                  autorizó a ${tercero} para recoger a ${menor}
                  (${a.estudiante.grupo ?? ''}) el ${dia}.
                </p>
                <p>
                  En la portería, escanea su pase temporal y coteja su documento
                  de identidad físico.
                </p>
              `
            : html`
                <p>
                  ${tercero} ya no está autorizado para recoger a ${menor}
                  (${a.estudiante.grupo ?? ''}) el ${dia}. Su pase quedó
                  revocado.
                </p>
              `,
      });
      return { nombre: docente.nombre, avisada: true };
    } catch (error) {
      this.logger.warn(
        `No salió el aviso de autorización ${que}: ${String(error)}`,
      );
      return { nombre: docente.nombre, avisada: false };
    }
  }
}
