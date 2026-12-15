import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { horaLocal, hoyLocal } from '../../common/fecha-local.js';
import { Reloj } from '../../common/reloj.js';
import type { Env } from '../../config/env.validation.js';
import { AuditoriaService } from '../auditoria/auditoria.service.js';
import { HoraSalidaService } from '../grupos/hora-salida.service.js';
import { RestriccionesPort } from '../restricciones/restricciones.port.js';
import type { UsuarioAutenticado } from '../usuarios/usuario.types.js';
import { CodigoPaseService } from './codigo-pase.service.js';
import type { Cargo, PaseDeHoy, PaseGuardado, Vigencia } from './pase.types.js';
import { PasesRepository } from './pases.repository.js';
import { enMinutos, sumarMinutos } from './vigencia.js';

/**
 * HU04: el pase del acudiente titular. No se «solicita»: existe al abrir la
 * aplicación. Vale para la jornada de hoy y hasta la hora de salida efectiva
 * de su grupo más el margen de la fila (D-35).
 */
@Injectable()
export class PasesService {
  private readonly margen: number;

  constructor(
    private readonly pases: PasesRepository,
    private readonly horas: HoraSalidaService,
    private readonly restricciones: RestriccionesPort,
    private readonly codigos: CodigoPaseService,
    private readonly auditoria: AuditoriaService,
    private readonly reloj: Reloj,
    config: ConfigService<Env, true>,
  ) {
    this.margen = config.get('PASE_MARGEN_MINUTOS', { infer: true });
  }

  /** HU04-E1: un pase por cada estudiante activo a cargo. */
  async mios(actor: UsuarioAutenticado, ip?: string): Promise<PaseDeHoy[]> {
    const hoy = hoyLocal(this.reloj.ahora());
    const cargos = await this.pases.cargosDe({ uuid: actor.uuid });
    if (cargos.length === 0) {
      return [];
    }
    const ids = cargos.map((c) => c.estudianteId);
    const [entregas, bloqueados] = await Promise.all([
      this.pases.entregasDe(ids, hoy),
      this.restricciones.bloqueados(cargos[0].acudiente.numeroDocumento, ids),
    ]);

    const resultado: PaseDeHoy[] = [];
    for (const cargo of cargos) {
      const vigencia = await this.vigencia(cargo.grupoId, hoy);
      const entrega = entregas.get(cargo.estudianteId);
      const base: Omit<PaseDeHoy, 'estado' | 'codigo'> = {
        jornada: hoy,
        vigencia,
        entrega: entrega
          ? { momento: entrega.momento.toISOString(), adulto: entrega.adulto }
          : null,
        estudiante: cargo.estudiante,
        portador: cargo.acudiente,
      };
      const sinCodigo = (estado: PaseDeHoy['estado']) =>
        resultado.push({ ...base, estado, codigo: null });

      // HU04-E4: antes que nada, y sin explicar la medida (RN-S34).
      if (bloqueados.has(cargo.estudianteId)) {
        await this.revocar(cargo, hoy, actor, ip);
        resultado.push({
          ...base,
          vigencia: null,
          estado: 'BLOQUEADO',
          codigo: null,
        });
      } else if (entrega) {
        sinCodigo('USADO');
      } else if (!vigencia) {
        sinCodigo('SIN_CLASE');
      } else if (!this.enHora(vigencia)) {
        sinCodigo('VENCIDO');
      } else {
        const pase = await this.emitir(cargo, hoy, actor, ip);
        resultado.push({
          ...base,
          estado: 'VIGENTE',
          codigo: this.codigos.para(pase.uuid),
        });
      }
    }
    return resultado;
  }

  /** El pase del titular para hoy; si es la primera vez, queda en la bitácora. */
  async emitir(
    cargo: Cargo,
    jornada: string,
    actor: UsuarioAutenticado,
    ip?: string,
  ): Promise<PaseGuardado> {
    const { pase, nuevo } = await this.pases.emitirTitular(cargo, jornada);
    if (nuevo) {
      await this.auditoria.registrar({
        accion: 'PASE_GENERADO',
        // En la validación manual (HU06-E7) quien lo provoca es la docente.
        usuarioId: await this.pases.idDeCuenta(actor.uuid),
        rol: actor.rol,
        entidad: 'pase',
        entidadId: pase.uuid,
        detalle: {
          tipo: 'TITULAR',
          estudiante: cargo.estudiante.uuid,
          jornada,
        },
        ip,
      });
    }
    return pase;
  }

  /** Hasta cuándo sirve un pase de ese grupo ese día; `null` si no hay clase. */
  async vigencia(
    grupoId: string | null,
    jornada: string,
  ): Promise<Vigencia | null> {
    if (!grupoId) {
      return null;
    }
    const { hora } = await this.horas.efectiva(grupoId, jornada);
    return hora
      ? { horaSalida: hora, validoHasta: sumarMinutos(hora, this.margen) }
      : null;
  }

  /** Si la hora local de ahora no pasó de la vigencia de hoy. */
  enHora(vigencia: Vigencia): boolean {
    const ahora = horaLocal(this.reloj.ahora());
    return enMinutos(ahora) <= enMinutos(vigencia.validoHasta);
  }

  private async revocar(
    cargo: Cargo,
    jornada: string,
    actor: UsuarioAutenticado,
    ip?: string,
  ): Promise<void> {
    const uuid = await this.pases.revocarTitular(
      cargo,
      jornada,
      this.reloj.ahora(),
    );
    if (uuid) {
      await this.auditoria.registrar({
        accion: 'PASE_INVALIDADO',
        usuarioId: cargo.acudienteId,
        rol: actor.rol,
        entidad: 'pase',
        entidadId: uuid,
        detalle: { motivo: 'RESTRICCION', estudiante: cargo.estudiante.uuid },
        ip,
      });
    }
  }
}
