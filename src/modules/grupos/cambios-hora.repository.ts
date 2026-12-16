import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import type { MotivoCambio } from './dto/cambio-hora.dto.js';
import type { CambioPuntual } from './grupo.types.js';

/** Una fila de `grupo_horario` con su vigencia. */
export interface VersionHorario {
  dia: number;
  hora: string;
  desde: string;
  hasta: string | null;
}

export interface NuevoCambioHora {
  grupoId: string;
  dias: { fecha: string; horaAnterior: string }[];
  hora: string;
  motivo: MotivoCambio;
  detalle: string | null;
  actorId: string;
}

/** Una autorización vigente para uno de los días que cambiaron (HU23-E3). */
export interface TerceroAfectado {
  fecha: string;
  tercero: string;
  /** Opcional: lo deja el titular al autorizar (HU05). */
  correo: string | null;
  estudiante: string;
  correoTitular: string | null;
}

const SELECT_CAMBIO = `
  SELECT c.cambio_uuid, DATE_FORMAT(c.fecha, '%Y-%m-%d') AS fecha,
         TIME_FORMAT(c.hora_nueva, '%H:%i') AS hora,
         TIME_FORMAT(c.hora_anterior, '%H:%i') AS hora_anterior,
         c.motivo, c.detalle, CONCAT(u.nombres, ' ', u.apellidos) AS autor
    FROM cambio_hora_salida c
    LEFT JOIN usuario u ON u.id = c.creado_por`;

function comoCambio(fila: Record<string, string | null>): CambioPuntual {
  return {
    cambio: String(fila.cambio_uuid),
    fecha: String(fila.fecha),
    hora: String(fila.hora),
    horaAnterior: String(fila.hora_anterior),
    motivo: String(fila.motivo),
    detalle: fila.detalle ? String(fila.detalle) : null,
    autor: fila.autor ? String(fila.autor) : null,
  };
}

/**
 * `cambio_hora_salida` (HU23) y lo que hace falta para la hora de salida
 * efectiva de una fecha: las versiones del horario semanal que la cubren y
 * a quién avisar. Sin reglas de negocio: deciden los servicios.
 */
@Injectable()
export class CambiosHoraRepository {
  constructor(@InjectDataSource() private readonly db: DataSource) {}

  /** Las versiones del horario semanal que rigieron en algún día del rango. */
  async horarioEntre(grupoId: string, desde: string, hasta: string): Promise<VersionHorario[]> {
    const filas = await this.db.query(
      `SELECT dia_semana, TIME_FORMAT(hora_salida, '%H:%i') AS hora,
              DATE_FORMAT(vigente_desde, '%Y-%m-%d') AS desde,
              DATE_FORMAT(vigente_hasta, '%Y-%m-%d') AS hasta
         FROM grupo_horario
        WHERE grupo_id = ? AND vigente_desde <= ?
          AND (vigente_hasta IS NULL OR vigente_hasta >= ?)`,
      [grupoId, hasta, desde],
    );
    return filas.map((f: Record<string, string | null>) => ({
      dia: Number(f.dia_semana),
      hora: String(f.hora),
      desde: String(f.desde),
      hasta: f.hasta ? String(f.hasta) : null,
    }));
  }

  /** Los cambios vigentes del grupo en esas fechas. */
  async vigentesEn(grupoId: string, fechas: string[]): Promise<CambioPuntual[]> {
    if (fechas.length === 0) {
      return [];
    }
    const filas = await this.db.query(
      `${SELECT_CAMBIO}
        WHERE c.grupo_id = ? AND c.fecha IN (?) AND c.estado = 'VIGENTE'
        ORDER BY c.fecha`,
      [grupoId, fechas],
    );
    return filas.map(comoCambio);
  }

  /** HU37-E2: los cambios vigentes de hoy en adelante. */
  async proximos(grupoId: string, hoy: string): Promise<CambioPuntual[]> {
    const filas = await this.db.query(
      `${SELECT_CAMBIO}
        WHERE c.grupo_id = ? AND c.fecha >= ? AND c.estado = 'VIGENTE'
        ORDER BY c.fecha`,
      [grupoId, hoy],
    );
    return filas.map(comoCambio);
  }

  /**
   * HU23-E1: una fila por fecha con el mismo `cambio_uuid`. Si una fecha ya
   * tenía un cambio vigente, ese pasa a REEMPLAZADO en la misma transacción
   * (nada se borra, RN-S16). Devuelve el identificador del cambio.
   */
  async registrar(cambio: NuevoCambioHora): Promise<string> {
    const uuid = randomUUID();
    await this.db.transaction(async (tx) => {
      await tx.query(
        `UPDATE cambio_hora_salida SET estado = 'REEMPLAZADO'
          WHERE grupo_id = ? AND fecha IN (?) AND estado = 'VIGENTE'`,
        [cambio.grupoId, cambio.dias.map((d) => d.fecha)],
      );
      for (const { fecha, horaAnterior } of cambio.dias) {
        await tx.query(
          `INSERT INTO cambio_hora_salida
             (cambio_uuid, grupo_id, fecha, hora_anterior, hora_nueva, motivo, detalle, creado_por)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            uuid,
            cambio.grupoId,
            fecha,
            horaAnterior,
            cambio.hora,
            cambio.motivo,
            cambio.detalle,
            cambio.actorId,
          ],
        );
      }
    });
    return uuid;
  }

  /**
   * HU23-E1, «A quién se notifica» (EP05): los acudientes con vínculo activo
   * de los estudiantes activos del grupo, la docente titular y el personal
   * administrativo activo (coordinación, D-04). Solo los que tienen correo;
   * los terceros van aparte (`tercerosAfectados`) y las excusas (HU18) se suman
   * cuando existan.
   */
  async correosDestinatarios(grupoId: string): Promise<string[]> {
    const filas = await this.db.query(
      `SELECT u.correo
         FROM estudiante e
         JOIN acudiente_estudiante ae ON ae.estudiante_id = e.id AND ae.estado = 'ACTIVO'
         JOIN usuario u ON u.id = ae.usuario_id
        WHERE e.grupo_id = ? AND e.estado = 'ACTIVO'
          AND u.estado <> 'INACTIVO' AND u.correo IS NOT NULL
       UNION
       SELECT d.correo
         FROM grupo g JOIN usuario d ON d.id = g.docente_id
        WHERE g.id = ? AND d.estado = 'ACTIVO' AND d.correo IS NOT NULL
       UNION
       SELECT a.correo
         FROM usuario a
        WHERE a.rol = 'ADMINISTRATIVO' AND a.estado = 'ACTIVO' AND a.correo IS NOT NULL`,
      [grupoId, grupoId],
    );
    return filas.map((f: Record<string, unknown>) => String(f.correo));
  }

  /** HU23-E3: las autorizaciones a terceros vigentes del grupo en esas fechas. */
  async tercerosAfectados(grupoId: string, fechas: string[]): Promise<TerceroAfectado[]> {
    const filas = await this.db.query(
      `SELECT DATE_FORMAT(a.fecha, '%Y-%m-%d') AS fecha, a.correo,
              CONCAT(a.nombres, ' ', a.apellidos) AS tercero,
              CONCAT(e.nombres, ' ', e.apellidos) AS estudiante,
              IF(u.estado <> 'INACTIVO', u.correo, NULL) AS correo_titular
         FROM autorizacion_tercero a
         JOIN estudiante e ON e.id = a.estudiante_id
         JOIN usuario u ON u.id = a.otorgada_por
        WHERE e.grupo_id = ? AND e.estado = 'ACTIVO'
          AND a.fecha IN (?) AND a.estado = 'VIGENTE'
        ORDER BY a.fecha, a.id`,
      [grupoId, fechas],
    );
    return filas.map((f: Record<string, string | null>) => ({
      fecha: String(f.fecha),
      tercero: String(f.tercero),
      correo: f.correo ? String(f.correo) : null,
      estudiante: String(f.estudiante),
      correoTitular: f.correo_titular ? String(f.correo_titular) : null,
    }));
  }
}
