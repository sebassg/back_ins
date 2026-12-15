import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import type { PaseGuardado } from '../pases/pase.types.js';

export interface NuevaEntrega {
  pase: PaseGuardado;
  grupoId: string;
  manual: boolean;
  documentoCotejado: boolean;
  docenteId: string;
  momento: Date;
}

/** `entrega`, la bitácora inmutable de la portería (RNF-04). */
@Injectable()
export class EntregasRepository {
  constructor(@InjectDataSource() private readonly db: DataSource) {}

  /**
   * HU06-E2, E3: registra la entrega e invalida el pase, en una transacción.
   * `null` si el pase dejó de estar vigente o el estudiante ya salió: dos
   * confirmaciones a la vez dejan una sola entrega.
   */
  async registrar(nueva: NuevaEntrega): Promise<string | null> {
    const { pase } = nueva;
    const uuid = randomUUID();
    try {
      return await this.db.transaction(async (tx) => {
        const [actual] = await tx.query(
          'SELECT estado FROM pase_qr WHERE id = ? FOR UPDATE',
          [pase.id],
        );
        if (actual?.estado !== 'VIGENTE') {
          return null;
        }
        await tx.query(
          `INSERT INTO entrega
             (uuid, estudiante_id, grupo_id, pase_id, jornada, tipo, adulto_nombre,
              adulto_tipo_documento, adulto_documento, parentesco, validacion_manual,
              documento_cotejado, docente_id, momento)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            uuid,
            pase.estudianteId,
            nueva.grupoId,
            pase.id,
            pase.jornada,
            pase.tipo,
            `${pase.adulto.nombres} ${pase.adulto.apellidos}`,
            pase.adulto.tipoDocumento,
            pase.adulto.numeroDocumento,
            pase.adulto.parentesco,
            nueva.manual,
            nueva.documentoCotejado,
            nueva.docenteId,
            nueva.momento,
          ],
        );
        await tx.query(
          `UPDATE pase_qr SET estado = 'USADO', usado_en = ? WHERE id = ?`,
          [nueva.momento, pase.id],
        );
        await tx.query(
          `UPDATE autorizacion_tercero SET estado = 'USADA' WHERE pase_id = ?`,
          [pase.id],
        );
        return uuid;
      });
    } catch (error) {
      if ((error as { errno?: number }).errno === 1062) {
        return null;
      }
      throw error;
    }
  }

  /** Los estudiantes activos del grupo con sus terceros autorizados ese día. */
  async estudiantesEnSalida(
    grupoId: string,
    jornada: string,
  ): Promise<
    {
      id: string;
      uuid: string;
      nombres: string;
      apellidos: string;
      terceros: string[];
    }[]
  > {
    const [estudiantes, terceros] = await Promise.all([
      this.db.query(
        `SELECT id, uuid, nombres, apellidos FROM estudiante
          WHERE grupo_id = ? AND estado = 'ACTIVO' ORDER BY nombres, apellidos, id`,
        [grupoId],
      ),
      this.db.query(
        `SELECT a.estudiante_id, CONCAT(a.nombres, ' ', a.apellidos) AS nombre
           FROM autorizacion_tercero a JOIN estudiante e ON e.id = a.estudiante_id
          WHERE e.grupo_id = ? AND a.fecha = ? AND a.estado = 'VIGENTE'
          ORDER BY a.id`,
        [grupoId, jornada],
      ),
    ]);
    return estudiantes.map((e: Record<string, unknown>) => ({
      id: String(e.id),
      uuid: String(e.uuid),
      nombres: String(e.nombres),
      apellidos: String(e.apellidos),
      terceros: terceros
        .filter(
          (t: Record<string, unknown>) =>
            String(t.estudiante_id) === String(e.id),
        )
        .map((t: Record<string, unknown>) => String(t.nombre)),
    }));
  }
}
