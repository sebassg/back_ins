import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { fecha, filasAfectadas } from '../../common/sql.js';
import type { Parentesco } from '../estudiantes/estudiante.types.js';
import type {
  Cargo,
  EntregaHecha,
  EstadoPase,
  PaseGuardado,
  TipoPase,
} from './pase.types.js';

type Fila = Record<string, unknown>;
const texto = (valor: unknown) => String(valor);

const SELECT_PASE = `
  SELECT p.id, p.uuid, p.tipo, DATE_FORMAT(p.jornada, '%Y-%m-%d') AS jornada,
         p.estado, p.usado_en, p.estudiante_id,
         e.uuid AS estudiante_uuid, e.nombres AS estudiante_nombres,
         e.apellidos AS estudiante_apellidos, e.grupo_id, g.nombre AS grupo,
         CONCAT(u.nombres, ' ', u.apellidos) AS titular_nombre,
         u.numero_documento AS titular_documento,
         COALESCE(a.nombres, u.nombres) AS nombres,
         COALESCE(a.apellidos, u.apellidos) AS apellidos,
         COALESCE(a.tipo_documento, u.tipo_documento) AS tipo_documento,
         COALESCE(a.numero_documento, u.numero_documento) AS numero_documento,
         COALESCE(a.parentesco, ae.parentesco, 'OTRO') AS parentesco,
         (e.estado = 'ACTIVO' AND u.estado <> 'INACTIVO'
           AND COALESCE(ae.titular AND ae.estado = 'ACTIVO', FALSE)) AS vinculo_vigente
    FROM pase_qr p
    JOIN estudiante e ON e.id = p.estudiante_id
    LEFT JOIN grupo g ON g.id = e.grupo_id
    JOIN usuario u ON u.id = p.acudiente_id
    LEFT JOIN acudiente_estudiante ae
           ON ae.estudiante_id = p.estudiante_id AND ae.usuario_id = p.acudiente_id
    LEFT JOIN autorizacion_tercero a ON a.pase_id = p.id`;

function comoPase(f: Fila): PaseGuardado {
  return {
    id: texto(f.id),
    uuid: texto(f.uuid),
    tipo: f.tipo as TipoPase,
    jornada: texto(f.jornada),
    estado: f.estado as EstadoPase,
    usadoEn: f.usado_en ? fecha(f.usado_en) : null,
    estudianteId: texto(f.estudiante_id),
    grupoId: f.grupo_id ? texto(f.grupo_id) : null,
    estudiante: {
      uuid: texto(f.estudiante_uuid),
      nombres: texto(f.estudiante_nombres),
      apellidos: texto(f.estudiante_apellidos),
      grupo: f.grupo ? texto(f.grupo) : null,
    },
    adulto: {
      nombres: texto(f.nombres),
      apellidos: texto(f.apellidos),
      tipoDocumento: texto(f.tipo_documento),
      numeroDocumento: texto(f.numero_documento),
      parentesco: f.parentesco as Parentesco,
    },
    titular: {
      nombre: texto(f.titular_nombre),
      numeroDocumento: texto(f.titular_documento),
    },
    vinculoVigente: Boolean(Number(f.vinculo_vigente)),
  };
}

/** `pase_qr` y lo que hace falta para emitir y validar. Sin reglas de negocio. */
@Injectable()
export class PasesRepository {
  constructor(@InjectDataSource() private readonly db: DataSource) {}

  /**
   * Los estudiantes activos de los que esa persona es acudiente titular con
   * el vínculo activo, por su cuenta o por su documento (HU06-E8).
   */
  async cargosDe(
    quien: { uuid: string } | { numeroDocumento: string },
  ): Promise<Cargo[]> {
    const [condicion, valor] =
      'uuid' in quien
        ? ['u.uuid = ?', quien.uuid]
        : ['u.numero_documento = ?', quien.numeroDocumento];
    const filas = await this.db.query(
      `SELECT e.id AS estudiante_id, e.uuid AS estudiante_uuid,
              e.nombres AS estudiante_nombres, e.apellidos AS estudiante_apellidos,
              e.grupo_id, g.nombre AS grupo, ae.parentesco, u.id AS acudiente_id,
              u.nombres, u.apellidos, u.tipo_documento, u.numero_documento
         FROM acudiente_estudiante ae
         JOIN usuario u ON u.id = ae.usuario_id
         JOIN estudiante e ON e.id = ae.estudiante_id
         LEFT JOIN grupo g ON g.id = e.grupo_id
        WHERE ${condicion} AND u.rol = 'ACUDIENTE' AND u.estado <> 'INACTIVO'
          AND ae.titular AND ae.estado = 'ACTIVO' AND e.estado = 'ACTIVO'
        ORDER BY e.nombres, e.apellidos, e.id`,
      [valor],
    );
    return filas.map((f: Fila): Cargo => ({
      estudianteId: texto(f.estudiante_id),
      grupoId: f.grupo_id ? texto(f.grupo_id) : null,
      estudiante: {
        uuid: texto(f.estudiante_uuid),
        nombres: texto(f.estudiante_nombres),
        apellidos: texto(f.estudiante_apellidos),
        grupo: f.grupo ? texto(f.grupo) : null,
      },
      acudienteId: texto(f.acudiente_id),
      acudiente: {
        nombres: texto(f.nombres),
        apellidos: texto(f.apellidos),
        tipoDocumento: texto(f.tipo_documento),
        numeroDocumento: texto(f.numero_documento),
        parentesco: f.parentesco as Parentesco,
      },
    }));
  }

  async idDeCuenta(uuid: string): Promise<string | null> {
    const [fila] = await this.db.query(
      'SELECT id FROM usuario WHERE uuid = ?',
      [uuid],
    );
    return fila ? texto(fila.id) : null;
  }

  async porUuid(uuid: string): Promise<PaseGuardado | null> {
    const [fila] = await this.db.query(`${SELECT_PASE} WHERE p.uuid = ?`, [
      uuid,
    ]);
    return fila ? comoPase(fila) : null;
  }

  /**
   * HU04-E1: el pase del titular para esa jornada; si no existe, lo crea. Dos
   * peticiones a la vez terminan en el mismo pase: lo garantiza
   * `uq_pase_titular`.
   */
  async emitirTitular(
    cargo: Cargo,
    jornada: string,
  ): Promise<{ pase: PaseGuardado; nuevo: boolean }> {
    const existente = await this.titularDe(cargo, jornada);
    if (existente) {
      return { pase: existente, nuevo: false };
    }
    const uuid = randomUUID();
    await this.db.query(
      `INSERT INTO pase_qr (uuid, estudiante_id, acudiente_id, tipo, jornada)
       VALUES (?, ?, ?, 'TITULAR', ?)
       ON DUPLICATE KEY UPDATE id = id`,
      [uuid, cargo.estudianteId, cargo.acudienteId, jornada],
    );
    const pase = await this.titularDe(cargo, jornada);
    if (!pase) {
      throw new Error('El pase recién emitido no se encontró');
    }
    return { pase, nuevo: pase.uuid === uuid };
  }

  private async titularDe(
    cargo: Cargo,
    jornada: string,
  ): Promise<PaseGuardado | null> {
    const [fila] = await this.db.query(
      `${SELECT_PASE}
        WHERE p.estudiante_id = ? AND p.acudiente_id = ? AND p.jornada = ?
          AND p.tipo = 'TITULAR' AND p.estado <> 'REVOCADO'`,
      [cargo.estudianteId, cargo.acudienteId, jornada],
    );
    return fila ? comoPase(fila) : null;
  }

  /** HU04-E5: revoca el pase vigente del titular; devuelve cuáles eran. */
  async revocarTitular(
    cargo: Cargo,
    jornada: string,
    ahora: Date,
  ): Promise<string | null> {
    const pase = await this.titularDe(cargo, jornada);
    if (pase?.estado !== 'VIGENTE') {
      return null;
    }
    const resultado = await this.db.query(
      `UPDATE pase_qr SET estado = 'REVOCADO', revocado_en = ?
        WHERE id = ? AND estado = 'VIGENTE'`,
      [ahora, pase.id],
    );
    return filasAfectadas(resultado) === 1 ? pase.uuid : null;
  }

  /**
   * HU06-E8: los pases de tercero de ese documento. Los de hoy si los hay; si
   * no, el más cercano de otra fecha, para poder decir «era para otro día».
   */
  async deTercero(
    numeroDocumento: string,
    hoy: string,
  ): Promise<PaseGuardado[]> {
    const filas = await this.db.query(
      `${SELECT_PASE}
        WHERE a.numero_documento = ? AND a.estado <> 'CANCELADA'
        ORDER BY ABS(DATEDIFF(p.jornada, ?)), p.id DESC
        LIMIT 20`,
      [numeroDocumento, hoy],
    );
    const pases: PaseGuardado[] = filas.map(comoPase);
    const deHoy = pases.filter((p) => p.jornada === hoy);
    return deHoy.length > 0 ? deHoy : pases.slice(0, 1);
  }

  /** Las entregas ya hechas de esos estudiantes en una jornada. */
  async entregasDe(
    estudianteIds: string[],
    jornada: string,
  ): Promise<Map<string, EntregaHecha>> {
    if (estudianteIds.length === 0) {
      return new Map();
    }
    const filas = await this.db.query(
      `SELECT estudiante_id, pase_id, momento, adulto_nombre, tipo, validacion_manual
         FROM entrega WHERE jornada = ? AND estudiante_id IN (?)`,
      [jornada, estudianteIds],
    );
    return new Map(
      filas.map((f: Fila): [string, EntregaHecha] => [
        texto(f.estudiante_id),
        {
          estudianteId: texto(f.estudiante_id),
          paseId: texto(f.pase_id),
          momento: fecha(f.momento),
          adulto: texto(f.adulto_nombre),
          tipo: f.tipo as TipoPase,
          manual: Boolean(Number(f.validacion_manual)),
        },
      ]),
    );
  }
}
