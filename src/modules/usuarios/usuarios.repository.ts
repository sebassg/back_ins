import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, type EntityManager } from 'typeorm';
import {
  ConflictoDeRegistro,
  comoConflicto,
  type MapaDeConflictos,
} from '../../common/conflicto.js';
import { fecha, filasAfectadas, idInsertado } from '../../common/sql.js';
import type {
  CuentaDePersonal,
  CuentaParaLogin,
  EstadoUsuario,
  FichaDeCuenta,
  PerfilUsuario,
  Rol,
  TipoDocumento,
} from './usuario.types.js';

export { ConflictoDeRegistro };

/** HU28-E3: qué dato choca cuando una llave única de `usuario` rechaza la cuenta. */
const CONFLICTOS_DE_CUENTA: MapaDeConflictos = {
  uq_usuario_documento: {
    campo: 'numeroDocumento',
    mensaje: 'Ya existe una cuenta con ese número de documento',
  },
  uq_usuario_correo: {
    campo: 'correo',
    mensaje: 'Ya existe una cuenta con ese correo electrónico',
  },
  uq_usuario_institucional: {
    campo: 'usuarioInstitucional',
    mensaje: 'Ya existe una cuenta con ese usuario institucional',
  },
};

/** Una cuenta y el correo registrado al que se le envían los enlaces. */
export interface CuentaConCorreo {
  uuid: string;
  correo: string;
}

/** Los datos personales de una cuenta, para decidir si se puede reutilizar. */
export interface CuentaExistente {
  id: string;
  uuid: string;
  rol: Rol;
  estado: EstadoUsuario;
  tipoDocumento: TipoDocumento;
  nombres: string;
  apellidos: string;
  correo: string | null;
  telefono: string | null;
}

/** Lo que HU01-E1 pide para abrir la cuenta del acudiente titular. */
export interface NuevoAcudiente {
  tipoDocumento: TipoDocumento;
  numeroDocumento: string;
  nombres: string;
  apellidos: string;
  correo: string;
  telefono?: string;
}

/** Lo que HU28-E1 pide para abrir la cuenta de un funcionario. */
export interface NuevaCuentaDePersonal extends NuevoAcudiente {
  usuarioInstitucional: string;
  rol: Extract<Rol, 'DOCENTE' | 'ADMINISTRATIVO'>;
}

/** HU29-E1: los filtros del listado; los que faltan no restringen. */
export interface FiltrosDeCuentas {
  rol?: NuevaCuentaDePersonal['rol'];
  estado?: EstadoUsuario;
  buscar?: string;
  pagina: number;
  porPagina: number;
}

/**
 * Consultas sobre `usuario` (y `credencial` cuando se lee para entrar). Sin
 * reglas de negocio: deciden los servicios.
 */
@Injectable()
export class UsuariosRepository {
  constructor(@InjectDataSource() private readonly db: DataSource) {}

  /**
   * Una sola puerta de acceso (HU27, HU28-E2): el acudiente entra con su
   * documento y el personal también puede hacerlo con su usuario institucional.
   * Si un mismo texto fuera el documento de una persona y el usuario de otra,
   * gana el documento; HU28 impide crear ese choque, esto solo lo desempata.
   */
  async buscarParaLogin(
    identificador: string,
  ): Promise<CuentaParaLogin | null> {
    const [fila] = await this.db.query(
      `SELECT u.id, u.uuid, u.rol, u.estado, u.nombres, u.apellidos,
              c.hash_contrasena, c.bloqueado_hasta
         FROM usuario u
         JOIN credencial c ON c.usuario_id = u.id
        WHERE u.numero_documento = ? OR u.usuario_institucional = LOWER(?)
        ORDER BY u.numero_documento = ? DESC
        LIMIT 1`,
      [identificador, identificador, identificador],
    );
    if (!fila) {
      return null;
    }
    return {
      id: String(fila.id),
      uuid: fila.uuid,
      rol: fila.rol,
      estado: fila.estado,
      nombres: fila.nombres,
      apellidos: fila.apellidos,
      hashContrasena: fila.hash_contrasena ?? null,
      bloqueadoHasta: fila.bloqueado_hasta ? fecha(fila.bloqueado_hasta) : null,
    };
  }

  async buscarEstado(
    uuid: string,
  ): Promise<{ id: string; rol: Rol; estado: EstadoUsuario } | null> {
    const [fila] = await this.db.query(
      'SELECT id, rol, estado FROM usuario WHERE uuid = ?',
      [uuid],
    );
    return fila
      ? { id: String(fila.id), rol: fila.rol, estado: fila.estado }
      : null;
  }

  async perfil(uuid: string): Promise<PerfilUsuario | null> {
    const [fila] = await this.db.query(
      `SELECT uuid, tipo_documento, numero_documento, nombres, apellidos, correo,
              usuario_institucional, rol, estado
         FROM usuario WHERE uuid = ?`,
      [uuid],
    );
    if (!fila) {
      return null;
    }
    return {
      uuid: fila.uuid,
      tipoDocumento: fila.tipo_documento,
      numeroDocumento: fila.numero_documento,
      nombres: fila.nombres,
      apellidos: fila.apellidos,
      correo: fila.correo ?? null,
      usuarioInstitucional: fila.usuario_institucional ?? null,
      rol: fila.rol,
      estado: fila.estado,
    };
  }

  /**
   * HU28-E3: si el usuario institucional ya lo tiene otra cuenta, o si es el
   * número de documento de alguien (los CE, PA y PEP admiten letras), la
   * puerta única de acceso quedaría ambigua.
   */
  async usuarioInstitucionalEnUso(usuario: string): Promise<boolean> {
    const [fila] = await this.db.query(
      `SELECT 1 AS si FROM usuario
        WHERE usuario_institucional = ? OR numero_documento = ?
        LIMIT 1`,
      [usuario, usuario],
    );
    return Boolean(fila);
  }

  /**
   * HU28-E1: abre la cuenta de un funcionario en su propia transacción. Nace
   * sin contraseña y pendiente de activación, como la del acudiente: la
   * persona la define con el enlace (RN-S01, RN-S02).
   *
   * @throws ConflictoDeRegistro si una llave única la rechaza (HU28-E3).
   */
  async crearCuenta(
    datos: NuevaCuentaDePersonal,
    creadoPor: string,
  ): Promise<{ id: string; uuid: string }> {
    try {
      return await this.db.transaction((tx) =>
        this.insertarCuentaEn(
          tx,
          datos,
          datos.rol,
          creadoPor,
          datos.usuarioInstitucional,
        ),
      );
    } catch (error) {
      throw comoConflicto(error, CONFLICTOS_DE_CUENTA) ?? error;
    }
  }

  /**
   * HU29-E1: las cuentas del personal, sin acudientes. De `credencial` solo
   * sale el último ingreso: ni el hash, ni los intentos, ni el bloqueo.
   */
  async buscarCuentas({
    rol,
    estado,
    buscar,
    pagina,
    porPagina,
  }: FiltrosDeCuentas): Promise<{
    total: number;
    usuarios: CuentaDePersonal[];
  }> {
    const condiciones = [`u.rol IN ('DOCENTE', 'ADMINISTRATIVO')`];
    const valores: unknown[] = [];
    if (rol) {
      condiciones.push('u.rol = ?');
      valores.push(rol);
    }
    if (estado) {
      condiciones.push('u.estado = ?');
      valores.push(estado);
    }
    if (buscar) {
      const patron = `%${buscar.replace(/[\\%_]/g, '\\$&')}%`;
      condiciones.push(
        `(CONCAT(u.nombres, ' ', u.apellidos) LIKE ? OR u.numero_documento LIKE ?
          OR u.usuario_institucional LIKE ?)`,
      );
      valores.push(patron, patron, patron.toLowerCase());
    }
    const donde = condiciones.join(' AND ');
    const [{ total }] = await this.db.query(
      `SELECT COUNT(*) AS total FROM usuario u WHERE ${donde}`,
      valores,
    );
    const filas = await this.db.query(
      `SELECT u.uuid, u.tipo_documento, u.numero_documento, u.nombres,
              u.apellidos, u.usuario_institucional, u.rol, u.estado,
              c.ultimo_ingreso_en
         FROM usuario u
         LEFT JOIN credencial c ON c.usuario_id = u.id
        WHERE ${donde}
        ORDER BY u.nombres, u.apellidos, u.id
        LIMIT ? OFFSET ?`,
      [...valores, porPagina, (pagina - 1) * porPagina],
    );
    return {
      total: Number(total),
      usuarios: filas.map((f: Record<string, unknown>): CuentaDePersonal => ({
        uuid: f.uuid as string,
        tipoDocumento: f.tipo_documento as string,
        numeroDocumento: f.numero_documento as string,
        nombres: f.nombres as string,
        apellidos: f.apellidos as string,
        usuarioInstitucional: (f.usuario_institucional as string) ?? null,
        rol: f.rol as Rol,
        estado: f.estado as EstadoUsuario,
        ultimoIngreso: f.ultimo_ingreso_en
          ? fecha(f.ultimo_ingreso_en).toISOString()
          : null,
      })),
    };
  }

  /** HU29-E2: la ficha de una cuenta del personal, con quién la creó y si ya la activó. */
  async fichaCuenta(uuid: string): Promise<FichaDeCuenta | null> {
    const [fila] = await this.db.query(
      `SELECT u.uuid, u.tipo_documento, u.numero_documento, u.nombres, u.apellidos,
              u.correo, u.usuario_institucional, u.telefono, u.rol, u.estado,
              u.creado_en, c.hash_contrasena IS NOT NULL AS activada,
              c.ultimo_ingreso_en,
              CONCAT(autor.nombres, ' ', autor.apellidos) AS creado_por
         FROM usuario u
         JOIN credencial c ON c.usuario_id = u.id
         LEFT JOIN usuario autor ON autor.id = u.creado_por
        WHERE u.uuid = ? AND u.rol IN ('DOCENTE', 'ADMINISTRATIVO')`,
      [uuid],
    );
    if (!fila) {
      return null;
    }
    return {
      uuid: fila.uuid,
      tipoDocumento: fila.tipo_documento,
      numeroDocumento: fila.numero_documento,
      nombres: fila.nombres,
      apellidos: fila.apellidos,
      correo: fila.correo ?? null,
      usuarioInstitucional: fila.usuario_institucional ?? null,
      telefono: fila.telefono ?? null,
      rol: fila.rol,
      estado: fila.estado,
      creadoPor: fila.creado_por ?? null,
      creadoEn: fecha(fila.creado_en).toISOString(),
      activada: Boolean(Number(fila.activada)),
      ultimoIngreso: fila.ultimo_ingreso_en
        ? fecha(fila.ultimo_ingreso_en).toISOString()
        : null,
    };
  }

  /** La cuenta del documento si está en `estado`, con un correo registrado. */
  async buscarCorreoPorDocumento(
    numeroDocumento: string,
    estado: EstadoUsuario,
  ): Promise<CuentaConCorreo | null> {
    const [fila] = await this.db.query(
      `SELECT uuid, correo FROM usuario
        WHERE numero_documento = ? AND estado = ? AND correo IS NOT NULL`,
      [numeroDocumento, estado],
    );
    return fila ? { uuid: fila.uuid, correo: fila.correo } : null;
  }

  /** Para `PasswordResetHandler.findUser()`: la cuenta ACTIVA con ese correo y su hash. */
  async buscarActivaPorCorreo(correo: string): Promise<{
    uuid: string;
    correo: string;
    hashContrasena: string | null;
  } | null> {
    const [fila] = await this.db.query(
      `SELECT u.uuid, u.correo, c.hash_contrasena
         FROM usuario u
         JOIN credencial c ON c.usuario_id = u.id
        WHERE u.correo = ? AND u.estado = 'ACTIVO'`,
      [correo],
    );
    return fila
      ? {
          uuid: fila.uuid,
          correo: fila.correo,
          hashContrasena: fila.hash_contrasena ?? null,
        }
      : null;
  }

  /** Si el correo sigue siendo el de la cuenta y la cuenta no está desactivada. */
  async correoVigente(uuid: string, correo: string): Promise<boolean> {
    const [fila] = await this.db.query(
      `SELECT 1 AS si FROM usuario
        WHERE uuid = ? AND correo = ? AND estado <> 'INACTIVO'`,
      [uuid, correo],
    );
    return Boolean(fila);
  }

  /**
   * HU31-E1: desactiva la cuenta; cerrar sus sesiones es el efecto de HU27-E3.
   * Las dos cosas, en una sola
   * transacción. `null` si la cuenta no existe o ya estaba inactiva.
   */
  async desactivarYRevocarSesiones(
    uuid: string,
  ): Promise<{ usuarioId: string; sesionesRevocadas: number } | null> {
    return this.db.transaction(async (tx) => {
      const [fila] = await tx.query(
        `SELECT id FROM usuario WHERE uuid = ? AND estado <> 'INACTIVO' FOR UPDATE`,
        [uuid],
      );
      if (!fila) {
        return null;
      }
      await tx.query(`UPDATE usuario SET estado = 'INACTIVO' WHERE id = ?`, [
        fila.id,
      ]);
      const revocadas = await tx.query(
        `UPDATE sesion
            SET revocada_en = NOW(3), motivo_revocacion = 'USUARIO_DESACTIVADO'
          WHERE usuario_id = ? AND revocada_en IS NULL`,
        [fila.id],
      );
      return {
        usuarioId: String(fila.id),
        sesionesRevocadas: filasAfectadas(revocadas),
      };
    });
  }

  /** La cuenta de un documento, con sus datos personales. Para HU01-E4 y HU01-E5. */
  async buscarPorDocumento(
    numeroDocumento: string,
  ): Promise<CuentaExistente | null> {
    const [fila] = await this.db.query(
      `SELECT id, uuid, rol, estado, tipo_documento, nombres, apellidos, correo, telefono
         FROM usuario WHERE numero_documento = ?`,
      [numeroDocumento],
    );
    if (!fila) {
      return null;
    }
    return {
      id: String(fila.id),
      uuid: fila.uuid,
      rol: fila.rol,
      estado: fila.estado,
      tipoDocumento: fila.tipo_documento,
      nombres: fila.nombres,
      apellidos: fila.apellidos,
      correo: fila.correo ?? null,
      telefono: fila.telefono ?? null,
    };
  }

  /** El `uuid` de quien ya usa ese correo, para no chocar con `uq_usuario_correo`. */
  async duenoDelCorreo(correo: string): Promise<string | null> {
    const [fila] = await this.db.query(
      'SELECT uuid FROM usuario WHERE correo = ?',
      [correo],
    );
    return fila ? fila.uuid : null;
  }

  /**
   * Abre la cuenta del acudiente dentro de una transacción ajena: HU01-E1
   * registra al estudiante y a su acudiente en un solo guardado, y es el
   * repositorio de estudiantes el que es dueño de esa transacción.
   *
   * La cuenta nace en `PENDIENTE_ACTIVACION` y con `hash_contrasena = NULL`,
   * igual que la semilla: nadie, ni quien la crea, conoce una contraseña
   * inicial. La persona la define con el enlace de activación (db/README.md §3).
   */
  async insertarAcudienteEn(
    tx: EntityManager,
    datos: NuevoAcudiente,
    creadoPor: string,
  ): Promise<{ id: string; uuid: string }> {
    return this.insertarCuentaEn(tx, datos, 'ACUDIENTE', creadoPor, null);
  }

  /**
   * Inserta `usuario` y su `credencial` con la contraseña en NULL dentro de la
   * transacción que se le pasa. La usan el acudiente de HU01 y el personal de
   * HU28: la diferencia es el rol y el usuario institucional.
   */
  private async insertarCuentaEn(
    tx: EntityManager,
    datos: NuevoAcudiente,
    rol: Rol,
    creadoPor: string,
    usuarioInstitucional: string | null,
  ): Promise<{ id: string; uuid: string }> {
    const uuid = randomUUID();
    const insercion = await tx.query(
      `INSERT INTO usuario (uuid, tipo_documento, numero_documento, nombres,
                            apellidos, correo, usuario_institucional, telefono,
                            rol, estado, creado_por)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDIENTE_ACTIVACION', ?)`,
      [
        uuid,
        datos.tipoDocumento,
        datos.numeroDocumento,
        datos.nombres,
        datos.apellidos,
        datos.correo,
        usuarioInstitucional,
        datos.telefono ?? null,
        rol,
        creadoPor,
      ],
    );
    const id = idInsertado(insercion);
    // La fila de credencial se crea junto con la cuenta para que el inicio de
    // sesión siempre pueda hacer el JOIN sin casos especiales.
    await tx.query(
      'INSERT INTO credencial (usuario_id, hash_contrasena) VALUES (?, NULL)',
      [id],
    );
    return { id, uuid };
  }

  /**
   * HU03-E2: los datos de contacto del acudiente. Solo toca las columnas que
   * llegan; `undefined` deja la columna como está.
   */
  async actualizarContacto(
    usuarioId: string,
    datos: { correo?: string; telefono?: string | null },
  ): Promise<void> {
    const columnas: string[] = [];
    const valores: unknown[] = [];
    if (datos.correo !== undefined) {
      columnas.push('correo = ?');
      valores.push(datos.correo);
    }
    if (datos.telefono !== undefined) {
      columnas.push('telefono = ?');
      valores.push(datos.telefono);
    }
    if (columnas.length === 0) {
      return;
    }
    await this.db.query(
      `UPDATE usuario SET ${columnas.join(', ')} WHERE id = ?`,
      [...valores, usuarioId],
    );
  }
}
