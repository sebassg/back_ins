import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpStatus,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { MENSAJE_SIN_PERMISO } from '../../common/acceso-denegado.filter.js';
import { horaLocal, hoyLocal } from '../../common/fecha-local.js';
import { Reloj } from '../../common/reloj.js';
import { AuditoriaService } from '../auditoria/auditoria.service.js';
import { fechaLegible } from '../grupos/cambios-hora.service.js';
import { GruposRepository } from '../grupos/grupos.repository.js';
import { MENSAJE_NO_ENCONTRADO } from '../grupos/grupos.service.js';
import { CodigoPaseService } from '../pases/codigo-pase.service.js';
import type { PaseGuardado } from '../pases/pase.types.js';
import { PasesRepository } from '../pases/pases.repository.js';
import { PasesService } from '../pases/pases.service.js';
import { RestriccionesPort } from '../restricciones/restricciones.port.js';
import type { UsuarioAutenticado } from '../usuarios/usuario.types.js';
import type { EntregarDto, ValidarDto } from './dto/entrega.dto.js';
import type {
  EntregaRegistrada,
  ResultadoValidacion,
  SalidaDelGrupo,
  Veredicto,
} from './entrega.types.js';
import { EntregasRepository } from './entregas.repository.js';

/** Un veredicto y el pase del que salió, si lo hubo. */
interface Evaluacion {
  veredicto: Veredicto;
  pase: PaseGuardado | null;
}

/**
 * HU06: validar en la portería y registrar la entrega. Validar no registra
 * nada; confirmar vuelve a decidir con las mismas reglas, sin confiar en el
 * veredicto anterior.
 */
@Injectable()
export class EntregasService {
  constructor(
    private readonly entregas: EntregasRepository,
    private readonly pasesRepo: PasesRepository,
    private readonly pases: PasesService,
    private readonly codigos: CodigoPaseService,
    private readonly grupos: GruposRepository,
    private readonly restricciones: RestriccionesPort,
    private readonly auditoria: AuditoriaService,
    private readonly reloj: Reloj,
  ) {}

  /** HU06-E1: la lista del grupo, con su avance y sus novedades. */
  async salida(
    grupoId: string,
    actor: UsuarioAutenticado,
  ): Promise<SalidaDelGrupo> {
    const grupo = await this.grupos.buscar(grupoId);
    if (!grupo) {
      throw new NotFoundException(MENSAJE_NO_ENCONTRADO);
    }
    if (grupo.docente?.uuid !== actor.uuid) {
      throw new ForbiddenException(MENSAJE_SIN_PERMISO);
    }
    const hoy = hoyLocal(this.reloj.ahora());
    const lista = await this.entregas.estudiantesEnSalida(grupoId, hoy);
    const ids = lista.map((e) => e.id);
    const [vigencia, hechas, restringidos] = await Promise.all([
      this.pases.vigencia(grupoId, hoy),
      this.pasesRepo.entregasDe(ids, hoy),
      this.restricciones.conRestriccion(ids),
    ]);
    return {
      grupo: { id: grupo.id, nombre: grupo.nombre },
      jornada: hoy,
      vigencia,
      entregados: hechas.size,
      total: lista.length,
      estudiantes: lista.map(({ id, ...e }) => {
        const hecha = hechas.get(id);
        return {
          ...e,
          estado: hecha ? 'ENTREGADO' : 'PRESENTE',
          entrega: hecha
            ? {
                momento: hecha.momento.toISOString(),
                adulto: hecha.adulto,
                tipo: hecha.tipo,
                manual: hecha.manual,
              }
            : null,
          restriccion: restringidos.has(id),
        };
      }),
    };
  }

  /**
   * HU06-E2 a E6, E8: el veredicto. Con un código es uno; con el documento, uno
   * por cada estudiante que ese adulto podría retirar.
   */
  async validar(
    dto: ValidarDto,
    actor: UsuarioAutenticado,
    ip?: string,
  ): Promise<Veredicto[]> {
    const evaluaciones = await this.evaluar(dto, actor, ip);
    const docenteId = await this.pasesRepo.idDeCuenta(actor.uuid);
    for (const { veredicto, pase } of evaluaciones) {
      if (veredicto.resultado !== 'AUTORIZADO') {
        await this.auditoria.registrar({
          accion: 'ENTREGA_BLOQUEADA',
          usuarioId: docenteId,
          rol: actor.rol,
          entidad: pase ? 'pase' : undefined,
          entidadId: pase?.uuid,
          detalle: {
            motivo: veredicto.resultado,
            manual: veredicto.manual,
            estudiante: veredicto.estudiante?.uuid ?? null,
          },
          ip,
        });
      }
    }
    return evaluaciones.map((e) => e.veredicto);
  }

  /** HU06-E2, E3: confirma la entrega, invalida el pase y la deja en la bitácora. */
  async entregar(
    dto: EntregarDto,
    actor: UsuarioAutenticado,
    ip?: string,
  ): Promise<EntregaRegistrada> {
    const evaluaciones = await this.evaluar(dto, actor, ip);
    const candidatas = dto.estudianteUuid
      ? evaluaciones.filter(
          (e) => e.veredicto.estudiante?.uuid === dto.estudianteUuid,
        )
      : evaluaciones;
    const elegida =
      candidatas.find((e) => e.veredicto.resultado === 'AUTORIZADO') ??
      candidatas.at(0);
    if (!elegida) {
      throw new NotFoundException(
        'Ese adulto no tiene pase para el estudiante',
      );
    }
    const { veredicto, pase } = elegida;
    if (veredicto.resultado !== 'AUTORIZADO' || !pase?.grupoId) {
      throw this.bloqueo(veredicto);
    }
    // RN-S24: el botón es una afirmación de la docente; sin ella no hay entrega.
    if (pase.tipo !== 'TITULAR' && !dto.documentoCotejado) {
      throw new BadRequestException({
        statusCode: HttpStatus.BAD_REQUEST,
        message: 'Coteja el documento físico del tercero antes de entregar',
        campo: 'documentoCotejado',
      });
    }
    const docenteId = await this.pasesRepo.idDeCuenta(actor.uuid);
    if (!docenteId) {
      throw new NotFoundException('Usuario no encontrado');
    }
    const momento = this.reloj.ahora();
    const manual = Boolean(dto.documento);
    const uuid = await this.entregas.registrar({
      pase,
      grupoId: pase.grupoId,
      manual,
      documentoCotejado: dto.documentoCotejado,
      docenteId,
      momento,
    });
    if (!uuid) {
      // Otra confirmación o una cancelación ganó la carrera: se dice cuál.
      const [otra] = await this.evaluar(
        { codigo: this.codigos.para(pase.uuid) },
        actor,
        ip,
      );
      throw this.bloqueo(otra.veredicto);
    }
    await this.auditoria.registrar({
      accion: 'ENTREGA_REGISTRADA',
      usuarioId: docenteId,
      rol: actor.rol,
      entidad: 'entrega',
      entidadId: uuid,
      detalle: {
        estudiante: pase.estudiante.uuid,
        pase: pase.uuid,
        tipo: pase.tipo,
        manual,
        documentoCotejado: dto.documentoCotejado,
      },
      ip,
    });
    return {
      uuid,
      momento: momento.toISOString(),
      estudiante: pase.estudiante,
      adulto: `${pase.adulto.nombres} ${pase.adulto.apellidos}`,
      tipo: pase.tipo,
      manual,
    };
  }

  private bloqueo(veredicto: Veredicto): ConflictException {
    return new ConflictException({
      statusCode: HttpStatus.CONFLICT,
      message: veredicto.motivo,
      codigo: veredicto.resultado,
    });
  }

  private async evaluar(
    dto: ValidarDto,
    actor: UsuarioAutenticado,
    ip?: string,
  ): Promise<Evaluacion[]> {
    if (dto.codigo) {
      const uuid = this.codigos.leer(dto.codigo);
      const pase = uuid ? await this.pasesRepo.porUuid(uuid) : null;
      return [
        pase
          ? await this.evaluarPase(pase, false)
          : this.desconocido(
              'Este código no es un pase de la institución',
              false,
            ),
      ];
    }

    const documento = dto.documento!;
    const hoy = hoyLocal(this.reloj.ahora());
    const [cargos, deTercero] = await Promise.all([
      this.pasesRepo.cargosDe({ numeroDocumento: documento }),
      this.pasesRepo.deTercero(documento, hoy),
    ]);
    const evaluaciones: Evaluacion[] = [];
    for (const cargo of cargos) {
      const pase = await this.pases.emitir(cargo, hoy, actor, ip);
      evaluaciones.push(await this.evaluarPase(pase, true));
    }
    for (const pase of deTercero) {
      // Un pase de otro día no aporta nada si hoy ya responde otro veredicto.
      if (pase.jornada === hoy || evaluaciones.length === 0) {
        evaluaciones.push(await this.evaluarPase(pase, true));
      }
    }
    return evaluaciones.length > 0
      ? evaluaciones
      : [
          this.desconocido(
            'Esta persona no está registrada como acudiente titular ni como tercero autorizado',
            true,
          ),
        ];
  }

  /** Las reglas, en orden de gravedad: la restricción siempre gana. */
  private async evaluarPase(
    pase: PaseGuardado,
    manual: boolean,
  ): Promise<Evaluacion> {
    const hoy = hoyLocal(this.reloj.ahora());
    const [porAdulto, porTitular, entregas, vigencia] = await Promise.all([
      this.restricciones.bloqueados(pase.adulto.numeroDocumento, [
        pase.estudianteId,
      ]),
      this.restricciones.bloqueados(pase.titular.numeroDocumento, [
        pase.estudianteId,
      ]),
      this.pasesRepo.entregasDe([pase.estudianteId], hoy),
      this.pases.vigencia(pase.grupoId, hoy),
    ]);
    const entrega = entregas.get(pase.estudianteId);
    const con = (
      resultado: ResultadoValidacion,
      motivo: string,
      entregadoEn: Date | null = null,
    ): Evaluacion => ({
      pase,
      veredicto: {
        resultado,
        motivo,
        manual,
        tipo: pase.tipo,
        adulto: pase.adulto,
        autorizo: pase.tipo === 'TITULAR' ? null : pase.titular.nombre,
        estudiante: pase.estudiante,
        entregadoEn: entregadoEn?.toISOString() ?? null,
      },
    });

    if (porAdulto.has(pase.estudianteId) || porTitular.has(pase.estudianteId)) {
      return con(
        'RESTRICCION',
        'No entregues al estudiante. Llama a coordinación',
      );
    }
    if (pase.jornada !== hoy) {
      return con(
        'VENCIDO',
        `Era válido para el ${fechaLegible(pase.jornada)}. Hoy es ${fechaLegible(hoy)}`,
      );
    }
    if (entrega) {
      const hora = horaLocal(entrega.momento);
      return con(
        'PASE_USADO',
        entrega.paseId === pase.id
          ? `Este pase ya se usó hoy a las ${hora}`
          : `El estudiante ya salió hoy a las ${hora} con ${entrega.adulto}`,
        entrega.momento,
      );
    }
    if (pase.estado === 'REVOCADO') {
      return con(
        'NO_AUTORIZADO',
        pase.tipo === 'TERCERO'
          ? 'El acudiente titular canceló esta autorización'
          : 'Este pase fue revocado',
      );
    }
    if (!pase.vinculoVigente) {
      return con(
        'NO_AUTORIZADO',
        'El titular de este pase ya no está a cargo del estudiante',
      );
    }
    if (!vigencia) {
      return con('VENCIDO', 'Hoy el grupo del estudiante no tiene clase');
    }
    if (!this.pases.enHora(vigencia)) {
      return con('VENCIDO', `Servía hasta las ${vigencia.validoHasta} de hoy`);
    }
    return con('AUTORIZADO', 'Puede retirar al estudiante');
  }

  private desconocido(motivo: string, manual: boolean): Evaluacion {
    return {
      pase: null,
      veredicto: {
        resultado: 'NO_AUTORIZADO',
        motivo,
        manual,
        tipo: null,
        adulto: null,
        autorizo: null,
        estudiante: null,
        entregadoEn: null,
      },
    };
  }
}
