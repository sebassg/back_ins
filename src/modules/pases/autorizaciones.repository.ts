import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { comoConflicto } from '../../common/conflicto.js';
import { fecha, idInsertado } from '../../common/sql.js';
import type { Parentesco } from '../estudiantes/estudiante.types.js';
import type { RegistrarAutorizacionDto } from './dto/autorizacion.dto.js';
import type { Adulto, Cargo, EstudianteDelPase } from './pase.types.js';

export interface AutorizacionGuardada {
  uuid: string;
  paseUuid: string;
  fecha: string;
  estado: 'VIGENTE' | 'USADA' | 'CANCELADA';
  usadaEn: Date | null;
  estudianteId: string;
  grupoId: string | null;
  estudiante: EstudianteDelPase;
  tercero: Adulto;
}

/** La docente titular a la que se le avisa. */
export interface DocenteAAvisar {
  nombre: string;
  correo: string | null;
}

type Fila = Record<string, unknown>;

const SELECT = `
  SELECT a.uuid, p.uuid AS pase_uuid, DATE_FORMAT(a.fecha, '%Y-%m-%d') AS fecha,
         a.estado, p.usado_en, a.estudiante_id, a.nombres, a.apellidos,
         a.tipo_documento, a.numero_documento, a.parentesco, e.grupo_id,
         e.uuid AS estudiante_uuid, e.nombres AS estudiante_nombres,
         e.apellidos AS estudiante_apellidos, g.nombre AS grupo
    FROM autorizacion_tercero a
    JOIN pase_qr p ON p.id = a.pase_id
    JOIN usuario u ON u.id = a.otorgada_por
    JOIN estudiante e ON e.id = a.estudiante_id
    LEFT JOIN grupo g ON g.id = e.grupo_id`;

function comoAutorizacion(f: Fila): AutorizacionGuardada {
  return {
    uuid: String(f.uuid),
    paseUuid: String(f.pase_uuid),
    fecha: String(f.fecha),
    estado: f.estado as AutorizacionGuardada['estado'],
    usadaEn: f.usado_en ? fecha(f.usado_en) : null,
    estudianteId: String(f.estudiante_id),
    grupoId: f.grupo_id ? String(f.grupo_id as string) : null,
    estudiante: {
      uuid: String(f.estudiante_uuid),
      nombres: String(f.estudiante_nombres),
      apellidos: String(f.estudiante_apellidos),
      grupo: (f.grupo as string | null) ?? null,
    },
    tercero: {
      nombres: String(f.nombres),
      apellidos: String(f.apellidos),
      tipoDocumento: String(f.tipo_documento),
      numeroDocumento: String(f.numero_documento),
      parentesco: f.parentesco as Parentesco,
    },
  };
}

/** `autorizacion_tercero` y su pase temporal (HU05). Sin reglas de negocio. */
@Injectable()
export class AutorizacionesRepository {
  constructor(@InjectDataSource() private readonly db: DataSource) {}

  /**
   * HU05-E1, E3: la autorización y su pase, en una sola transacción.
   *
   * @throws ConflictoDeRegistro si esa persona ya está autorizada ese día.
   */
  async registrar(
    cargo: Cargo,
    datos: RegistrarAutorizacionDto,
  ): Promise<{ uuid: string; paseUuid: string }> {
    const uuid = randomUUID();
    const paseUuid = randomUUID();
    try {
      await this.db.transaction(async (tx) => {
        const paseId = idInsertado(
          await tx.query(
            `INSERT INTO pase_qr (uuid, estudiante_id, acudiente_id, tipo, jornada)
             VALUES (?, ?, ?, 'TERCERO', ?)`,
            [paseUuid, cargo.estudianteId, cargo.acudienteId, datos.fecha],
          ),
        );
        await tx.query(
          `INSERT INTO autorizacion_tercero
             (uuid, estudiante_id, otorgada_por, pase_id, fecha, nombres, apellidos,
              tipo_documento, numero_documento, parentesco, correo)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            uuid,
            cargo.estudianteId,
            cargo.acudienteId,
            paseId,
            datos.fecha,
            datos.nombres,
            datos.apellidos,
            datos.tipoDocumento,
            datos.numeroDocumento,
            datos.parentesco,
            datos.correo ?? null,
          ],
        );
      });
    } catch (error) {
      throw (
        comoConflicto(error, {
          uq_autorizacion_vigente: {
            campo: 'numeroDocumento',
            mensaje: 'Esa persona ya está autorizada para ese día',
          },
        }) ?? error
      );
    }
    return { uuid, paseUuid };
  }

  /** HU05-E7: las que otorgó esa cuenta, de la más próxima a la más antigua. */
  async deTitular(titularUuid: string): Promise<AutorizacionGuardada[]> {
    const filas = await this.db.query(
      `${SELECT} WHERE u.uuid = ? ORDER BY a.fecha DESC, a.id DESC LIMIT 100`,
      [titularUuid],
    );
    return filas.map(comoAutorizacion);
  }

  /** Una autorización, solo si la otorgó esa cuenta. */
  async buscar(
    uuid: string,
    titularUuid: string,
  ): Promise<AutorizacionGuardada | null> {
    const [fila] = await this.db.query(
      `${SELECT} WHERE a.uuid = ? AND u.uuid = ?`,
      [uuid, titularUuid],
    );
    return fila ? comoAutorizacion(fila) : null;
  }

  /**
   * HU05-E7: cancela la autorización y revoca su pase. Bloquea primero el
   * pase, igual que la entrega: si las dos llegan a la vez, gana una sola.
   * `false` si ya no estaba vigente.
   */
  async cancelar(uuid: string, ahora: Date): Promise<boolean> {
    return this.db.transaction(async (tx) => {
      const [pase] = await tx.query(
        `SELECT p.id, p.estado FROM pase_qr p
           JOIN autorizacion_tercero a ON a.pase_id = p.id
          WHERE a.uuid = ? FOR UPDATE`,
        [uuid],
      );
      if (pase?.estado !== 'VIGENTE') {
        return false;
      }
      await tx.query(
        `UPDATE pase_qr SET estado = 'REVOCADO', revocado_en = ? WHERE id = ?`,
        [ahora, pase.id],
      );
      await tx.query(
        `UPDATE autorizacion_tercero SET estado = 'CANCELADA', cancelada_en = ?
          WHERE pase_id = ?`,
        [ahora, pase.id],
      );
      return true;
    });
  }

  /** La docente titular del grupo del estudiante, si tiene. */
  async docenteDe(estudianteId: string): Promise<DocenteAAvisar | null> {
    const [fila] = await this.db.query(
      `SELECT CONCAT(d.nombres, ' ', d.apellidos) AS nombre, d.correo
         FROM estudiante e
         JOIN grupo g ON g.id = e.grupo_id
         JOIN usuario d ON d.id = g.docente_id
        WHERE e.id = ? AND d.estado = 'ACTIVO'`,
      [estudianteId],
    );
    return fila
      ? { nombre: String(fila.nombre), correo: fila.correo ?? null }
      : null;
  }
}
