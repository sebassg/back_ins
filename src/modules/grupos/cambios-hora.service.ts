import {
  BadRequestException,
  ForbiddenException,
  HttpStatus,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { html, Mailer } from '@nestjs/mail';
import { MENSAJE_SIN_PERMISO } from '../../common/acceso-denegado.filter.js';
import { hoyLocal } from '../../common/fecha-local.js';
import { AuditoriaService } from '../auditoria/auditoria.service.js';
import type { UsuarioAutenticado } from '../usuarios/usuario.types.js';
import { UsuariosRepository } from '../usuarios/usuarios.repository.js';
import type { MotivoCambio, RegistrarCambioHoraDto } from './dto/cambio-hora.dto.js';
import { CambiosHoraRepository } from './cambios-hora.repository.js';
import { GruposRepository, type FilaGrupo } from './grupos.repository.js';
import { HoraSalidaService, type HoraEfectiva } from './hora-salida.service.js';
import { MENSAJE_NO_ENCONTRADO } from './grupos.service.js';

/** Cómo se lee el motivo en el aviso y en la pantalla. */
export const TEXTO_MOTIVO: Record<MotivoCambio, string> = {
  FESTIVIDAD: 'Festividad',
  REUNION_DOCENTES: 'Reunión de docentes',
  TERMINO_ANTICIPADO: 'Término anticipado de clases',
  JORNADA_PEDAGOGICA: 'Jornada pedagógica',
  OTRO: 'Otro',
};

const DIA_CORTO = new Intl.DateTimeFormat('es-CO', {
  weekday: 'short',
  day: 'numeric',
  month: 'short',
  timeZone: 'UTC',
});

/** `2026-12-18` → «vie 18 dic». */
export function fechaLegible(fecha: string): string {
  const [a, m, d] = fecha.split('-').map(Number);
  return DIA_CORTO.format(new Date(Date.UTC(a, m - 1, d)))
    .replace(/[,.]/g, '')
    .replace(' de ', ' ');
}

function rechazo(campo: string, mensaje: string, fechas: string[]): BadRequestException {
  return new BadRequestException({
    statusCode: HttpStatus.BAD_REQUEST,
    message: `${mensaje}: ${fechas.map(fechaLegible).join(', ')}`,
    campo,
    fechas,
  });
}

/** Lo que devuelve el registro: el cambio y a cuántos se avisó. */
export interface CambioRegistrado {
  cambio: string;
  dias: { fecha: string; horaAnterior: string; hora: string }[];
  avisados: number;
}

/**
 * HU23: el cambio puntual de la hora de salida de un grupo para uno o varios
 * días. Es una excepción fechada sobre el horario semanal (RN-S54): pasados
 * esos días, la salida vuelve sola a la hora habitual.
 */
@Injectable()
export class CambiosHoraService {
  private readonly logger = new Logger(CambiosHoraService.name);

  constructor(
    private readonly grupos: GruposRepository,
    private readonly cambios: CambiosHoraRepository,
    private readonly horas: HoraSalidaService,
    private readonly usuarios: UsuariosRepository,
    private readonly auditoria: AuditoriaService,
    private readonly mailer: Mailer,
  ) {}

  /** La fecha local de hoy; las pruebas la fijan con `vi.spyOn`. */
  hoy(): string {
    return hoyLocal();
  }

  /**
   * HU23-E1: registra el cambio y avisa. HU23-E2: rechaza un día pasado, un
   * día sin clase o la misma hora que ese día ya tiene (el motivo y los días
   * vacíos los rechaza el DTO). HU23-E4: la docente solo en los grupos de los
   * que es titular; el personal administrativo, en cualquiera.
   *
   * HU23-E3 no necesita escribir nada más: el pase y las autorizaciones
   * calculan su vigencia con la hora efectiva al validarse, así que la hora
   * nueva rige para ellos desde este momento.
   */
  async registrar(
    grupoId: string,
    dto: RegistrarCambioHoraDto,
    actor: UsuarioAutenticado,
    ip?: string,
  ): Promise<CambioRegistrado> {
    const grupo = await this.grupos.buscar(grupoId);
    if (!grupo) {
      throw new NotFoundException(MENSAJE_NO_ENCONTRADO);
    }
    const actorId = await this.idDe(actor);
    if (actor.rol === 'DOCENTE' && grupo.docenteId !== actorId) {
      throw new ForbiddenException(MENSAJE_SIN_PERMISO);
    }

    const fechas = [...dto.fechas].sort();
    const hoy = this.hoy();
    const pasadas = fechas.filter((f) => f < hoy);
    if (pasadas.length > 0) {
      throw rechazo('fechas', 'Ese día ya pasó', pasadas);
    }
    const efectivas = await this.horas.efectivas(grupoId, fechas);
    const sinClase = efectivas.filter((e) => e.hora === null).map((e) => e.fecha);
    if (sinClase.length > 0) {
      throw rechazo('fechas', 'Ese día el grupo no tiene clase', sinClase);
    }
    const iguales = efectivas.filter((e) => e.hora === dto.hora).map((e) => e.fecha);
    if (iguales.length > 0) {
      throw rechazo('hora', 'Esa ya es la hora de salida del grupo ese día', iguales);
    }

    const dias = efectivas.map((e: HoraEfectiva) => ({
      fecha: e.fecha,
      horaAnterior: e.hora!,
      hora: dto.hora,
    }));
    const detalle = dto.motivo === 'OTRO' ? (dto.detalle ?? null) : (dto.detalle || null);
    const cambio = await this.cambios.registrar({
      grupoId,
      dias,
      hora: dto.hora,
      motivo: dto.motivo,
      detalle,
      actorId,
    });
    await this.auditoria.registrar({
      accion: 'HORA_SALIDA_MODIFICADA',
      usuarioId: actorId,
      rol: actor.rol,
      entidad: 'grupo',
      entidadId: grupoId,
      detalle: {
        cambio,
        motivo: dto.motivo,
        detalleMotivo: detalle,
        dias: dias.map(({ fecha, horaAnterior, hora }) => ({
          fecha,
          anterior: horaAnterior,
          nueva: hora,
        })),
      },
      ip,
    });

    const avisados = await this.avisar(grupo, dias, dto.motivo, detalle);
    await this.auditoria.registrar({
      accion: 'AVISO_NOTIFICADO',
      usuarioId: actorId,
      rol: actor.rol,
      entidad: 'grupo',
      entidadId: grupoId,
      detalle: { cambio, canal: 'correo', destinatarios: avisados },
      ip,
    });
    return { cambio, dias, avisados };
  }

  /**
   * HU23-E1: el aviso a las familias, la titular y coordinación. Por correo
   * mientras D-11 no decida el canal; un correo que no sale no deshace el
   * cambio, que ya rige: se registra y se sigue con los demás.
   */
  private async avisar(
    grupo: FilaGrupo,
    dias: CambioRegistrado['dias'],
    motivo: MotivoCambio,
    detalle: string | null,
  ): Promise<number> {
    const correos = await this.cambios.correosDestinatarios(grupo.id);
    const razon = motivo === 'OTRO' && detalle ? detalle : TEXTO_MOTIVO[motivo];
    const resultados = await Promise.allSettled(
      correos.map((correo) =>
        this.mailer.send({
          to: correo,
          subject: `Cambio en la hora de salida de ${grupo.nombre}`,
          html: html`
            <p>La I.E. Esteban Ochoa cambió la hora de salida de ${grupo.nombre}.</p>
            <ul>
              ${dias.map(
                (d) =>
                  html`<li>${fechaLegible(d.fecha)}: salida a las ${d.hora} (habitual ${d.horaAnterior})</li>`,
              )}
            </ul>
            <p>Motivo: ${razon}.</p>
            <p>Los demás días la salida sigue siendo a la hora habitual.</p>
          `,
        }),
      ),
    );
    const fallidos = resultados.filter((r) => r.status === 'rejected').length;
    if (fallidos > 0) {
      this.logger.warn(`Aviso de cambio de hora: ${fallidos} de ${correos.length} correos no salieron`);
    }
    return correos.length - fallidos;
  }

  private async idDe(actor: UsuarioAutenticado): Promise<string> {
    const cuenta = await this.usuarios.buscarEstado(actor.uuid);
    if (!cuenta) {
      throw new NotFoundException('Usuario no encontrado');
    }
    return cuenta.id;
  }
}
