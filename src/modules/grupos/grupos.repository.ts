import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, type EntityManager } from 'typeorm';
import {
  comoConflicto,
  type MapaDeConflictos,
} from '../../common/conflicto.js';
import { fecha, idInsertado, json } from '../../common/sql.js';
import { sumarDias } from '../../common/fecha-local.js';
import type { Jornada } from '../estudiantes/estudiante.types.js';
import type {
  CambioDelGrupo,
  DiaDeClase,
  EstudianteDelGrupo,
  Titular,
} from './grupo.types.js';

/** HU36-E2: la llave única del nombre, con el mensaje del backlog. */
const CONFLICTOS: MapaDeConflictos = {
  uq_grupo_nombre: {
    campo: 'nombre',
    mensaje: 'Ya hay un grupo con ese nombre',
  },
};

/** Lo que el servicio necesita de la fila `grupo` para decidir. */
export interface FilaGrupo {
  id: string;
  nombre: string;
  jornada: Jornada;
  horaSalida: string;
  docenteId: string | null;
  docente: Titular | null;
  estudiantes: number;
}

export interface NuevoGrupo {
  nombre: string;
  horario: DiaDeClase[];
  horaReferencia: string;
  docenteId: string | null;
  actorId: string;
  /** La fecha local de hoy: el horario rige desde ese día (HU36-E1). */
  hoy: string;
}

const SELECT_GRUPO = `
  SELECT g.id, g.nombre, g.jornada, TIME_FORMAT(g.hora_salida, '%H:%i') AS hora_salida,
         g.docente_id, d.uuid AS docente_uuid, d.nombres AS docente_nombres,
         d.apellidos AS docente_apellidos,
         (SELECT COUNT(*) FROM estudiante e
           WHERE e.grupo_id = g.id AND e.estado = 'ACTIVO') AS estudiantes
    FROM grupo g
    LEFT JOIN usuario d ON d.id = g.docente_id`;

function comoFila(fila: Record<string, string | null>): FilaGrupo {
  return {
    id: String(fila.id),
    nombre: String(fila.nombre),
    jornada: fila.jornada as Jornada,
    horaSalida: String(fila.hora_salida),
    docenteId: fila.docente_id ? String(fila.docente_id) : null,
    docente: fila.docente_uuid
      ? {
          uuid: String(fila.docente_uuid),
          nombres: String(fila.docente_nombres),
          apellidos: String(fila.docente_apellidos),
        }
      : null,
    estudiantes: Number(fila.estudiantes),
  };
}

/**
 * Acceso a `grupo` y `grupo_horario`, y la lectura del historial del grupo en
 * `auditoria`. Sin reglas de negocio: deciden los servicios.
 */
@Injectable()
export class GruposRepository {
  constructor(@InjectDataSource() private readonly db: DataSource) {}

  /** HU37-E1, HU37-E4: todos los grupos, o solo los de una docente. */
  async listar(docenteId?: string): Promise<FilaGrupo[]> {
    const filas = await this.db.query(
      `${SELECT_GRUPO}
        WHERE (? IS NULL OR g.docente_id = ?)
        ORDER BY g.nombre`,
      [docenteId ?? null, docenteId ?? null],
    );
    return filas.map(comoFila);
  }

  async buscar(id: string): Promise<FilaGrupo | null> {
    const [fila] = await this.db.query(`${SELECT_GRUPO} WHERE g.id = ?`, [id]);
    return fila ? comoFila(fila) : null;
  }

  /**
   * El horario que rige en una fecha (RN-S54), por grupo. Los cambios
   * puntuales de HU23 todavía no existen; cuando existan, prevalecen sobre
   * esto en la hora efectiva de un día.
   */
  async horariosEn(
    grupoIds: string[],
    dia: string,
  ): Promise<Map<string, DiaDeClase[]>> {
    const horarios = new Map<string, DiaDeClase[]>(
      grupoIds.map((id) => [id, []]),
    );
    if (grupoIds.length === 0) {
      return horarios;
    }
    const filas = await this.db.query(
      `SELECT grupo_id, dia_semana, TIME_FORMAT(hora_salida, '%H:%i') AS hora
         FROM grupo_horario
        WHERE grupo_id IN (?) AND vigente_desde <= ?
          AND (vigente_hasta IS NULL OR vigente_hasta >= ?)
        ORDER BY grupo_id, dia_semana`,
      [grupoIds, dia, dia],
    );
    for (const fila of filas) {
      horarios
        .get(String(fila.grupo_id))
        ?.push({ dia: Number(fila.dia_semana), hora: String(fila.hora) });
    }
    return horarios;
  }

  /** HU38-E2: el horario que empieza a regir después de hoy, si lo hay. */
  async horarioProgramado(
    grupoId: string,
    hoy: string,
  ): Promise<{ vigenteDesde: string; horario: DiaDeClase[] } | null> {
    const filas = await this.db.query(
      `SELECT DATE_FORMAT(vigente_desde, '%Y-%m-%d') AS desde, dia_semana,
              TIME_FORMAT(hora_salida, '%H:%i') AS hora
         FROM grupo_horario
        WHERE grupo_id = ? AND vigente_desde > ? AND vigente_hasta IS NULL
        ORDER BY dia_semana`,
      [grupoId, hoy],
    );
    if (filas.length === 0) {
      return null;
    }
    return {
      vigenteDesde: String(filas[0].desde),
      horario: filas.map((fila: Record<string, unknown>) => ({
        dia: Number(fila.dia_semana),
        hora: String(fila.hora),
      })),
    };
  }

  /** HU37-E2: los estudiantes activos del grupo, sin datos sensibles. */
  async estudiantesActivos(grupoId: string): Promise<EstudianteDelGrupo[]> {
    const filas = await this.db.query(
      `SELECT uuid, nombres, apellidos FROM estudiante
        WHERE grupo_id = ? AND estado = 'ACTIVO'
        ORDER BY apellidos, nombres`,
      [grupoId],
    );
    return filas.map((fila: Record<string, unknown>): EstudianteDelGrupo => ({
      uuid: String(fila.uuid),
      nombres: String(fila.nombres),
      apellidos: String(fila.apellidos),
    }));
  }

  /**
   * HU38-E5: el historial del grupo, del más reciente al más antiguo, a nombre
   * de quien hizo cada cambio (RN-S42: se lee, nunca se reescribe).
   */
  async historial(grupoId: string): Promise<CambioDelGrupo[]> {
    const filas = await this.db.query(
      `SELECT a.accion, a.creado_en, a.detalle,
              CONCAT(u.nombres, ' ', u.apellidos) AS autor
         FROM auditoria a
         LEFT JOIN usuario u ON u.id = a.usuario_id
        WHERE a.entidad = 'grupo' AND a.entidad_id = ?
        ORDER BY a.creado_en DESC, a.id DESC`,
      [grupoId],
    );
    return filas.map((fila: Record<string, string | null>): CambioDelGrupo => ({
      accion: String(fila.accion),
      fecha: fecha(fila.creado_en).toISOString(),
      autor: fila.autor ? String(fila.autor) : null,
      detalle: json<Record<string, unknown>>(fila.detalle) ?? null,
    }));
  }

  /** HU36-E2: el nombre ya lo tiene otro grupo (la collation ignora mayúsculas). */
  async nombreEnUso(nombre: string, exceptoId?: string): Promise<boolean> {
    const [fila] = await this.db.query(
      'SELECT 1 AS si FROM grupo WHERE nombre = ? AND (? IS NULL OR id <> ?)',
      [nombre, exceptoId ?? null, exceptoId ?? null],
    );
    return Boolean(fila);
  }

  /** HU36-E1: el grupo y su horario, en una sola transacción. */
  async crear(grupo: NuevoGrupo): Promise<string> {
    try {
      return await this.db.transaction(async (tx) => {
        const id = idInsertado(
          await tx.query(
            `INSERT INTO grupo (nombre, hora_salida, docente_id, creado_por)
             VALUES (?, ?, ?, ?)`,
            [
              grupo.nombre,
              grupo.horaReferencia,
              grupo.docenteId,
              grupo.actorId,
            ],
          ),
        );
        await this.insertarHorario(
          tx,
          id,
          grupo.horario,
          grupo.hoy,
          grupo.actorId,
        );
        return id;
      });
    } catch (error) {
      throw comoConflicto(error, CONFLICTOS) ?? error;
    }
  }

  /** HU38-E1. */
  async renombrar(id: string, nombre: string): Promise<void> {
    try {
      await this.db.query('UPDATE grupo SET nombre = ? WHERE id = ?', [
        nombre,
        id,
      ]);
    } catch (error) {
      throw comoConflicto(error, CONFLICTOS) ?? error;
    }
  }

  /**
   * HU38-E2: el horario nuevo rige desde mañana (RN-S56). El vigente se cierra
   * hoy, así que hoy y los días pasados conservan su hora. Si ya había otro
   * horario programado para mañana (dos cambios el mismo día), ese nunca
   * llegó a regir ningún día y se reemplaza; el historial de `auditoria`
   * conserva los dos cambios.
   */
  async cambiarHorario(
    id: string,
    horario: DiaDeClase[],
    horaReferencia: string,
    hoy: string,
    actorId: string,
  ): Promise<string> {
    const manana = sumarDias(hoy, 1);
    await this.db.transaction(async (tx) => {
      await tx.query(
        'DELETE FROM grupo_horario WHERE grupo_id = ? AND vigente_desde > ?',
        [id, hoy],
      );
      await tx.query(
        `UPDATE grupo_horario SET vigente_hasta = ?
          WHERE grupo_id = ? AND vigente_hasta IS NULL`,
        [hoy, id],
      );
      await this.insertarHorario(tx, id, horario, manana, actorId);
      await tx.query('UPDATE grupo SET hora_salida = ? WHERE id = ?', [
        horaReferencia,
        id,
      ]);
    });
    return manana;
  }

  /** HU32-E1, HU32-E3: la titular nueva reemplaza a la anterior. */
  async asignarDocente(id: string, docenteId: string): Promise<void> {
    await this.db.query('UPDATE grupo SET docente_id = ? WHERE id = ?', [
      docenteId,
      id,
    ]);
  }

  private async insertarHorario(
    tx: EntityManager,
    grupoId: string,
    horario: DiaDeClase[],
    desde: string,
    actorId: string,
  ): Promise<void> {
    await tx.query(
      `INSERT INTO grupo_horario (grupo_id, dia_semana, hora_salida, vigente_desde, creado_por)
       VALUES ${horario.map(() => '(?, ?, ?, ?, ?)').join(', ')}`,
      horario.flatMap(({ dia, hora }) => [grupoId, dia, hora, desde, actorId]),
    );
  }
}
