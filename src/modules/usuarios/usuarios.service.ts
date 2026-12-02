import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { EmailVerificationService } from '@nestjs/authentication';
import { conflicto } from '../../common/conflicto.js';
import { AuditoriaService } from '../auditoria/auditoria.service.js';
import type { BuscarCuentasDto, CrearCuentaDto } from './dto/usuario.dto.js';
import type {
  CuentaDePersonal,
  FichaDeCuenta,
  PerfilUsuario,
  UsuarioAutenticado,
} from './usuario.types.js';
import {
  ConflictoDeRegistro,
  UsuariosRepository,
} from './usuarios.repository.js';

@Injectable()
export class UsuariosService {
  private readonly logger = new Logger(UsuariosService.name);

  constructor(
    private readonly usuarios: UsuariosRepository,
    private readonly auditoria: AuditoriaService,
    private readonly activacion: EmailVerificationService,
  ) {}

  /**
   * HU28-E1: abre la cuenta de un docente o de un administrativo, sin
   * contraseña y pendiente de activación, y le envía el enlace a su correo
   * institucional. HU28-E3: si el documento, el correo o el usuario ya
   * pertenecen a otra cuenta, el 409 nombra el campo.
   */
  async crearCuenta(
    dto: CrearCuentaDto,
    actor: UsuarioAutenticado,
    ip?: string,
  ): Promise<PerfilUsuario> {
    if (await this.usuarios.buscarPorDocumento(dto.numeroDocumento)) {
      throw conflicto(
        'numeroDocumento',
        'Ya existe una cuenta con ese número de documento',
      );
    }
    if (await this.usuarios.duenoDelCorreo(dto.correo)) {
      throw conflicto(
        'correo',
        'Ya existe una cuenta con ese correo electrónico',
      );
    }
    if (
      await this.usuarios.usuarioInstitucionalEnUso(dto.usuarioInstitucional)
    ) {
      throw conflicto(
        'usuarioInstitucional',
        'Ya existe una cuenta con ese usuario institucional',
      );
    }

    const actorDb = await this.usuarios.buscarEstado(actor.uuid);
    if (!actorDb) {
      throw new NotFoundException('Usuario no encontrado');
    }
    let creada: { id: string; uuid: string };
    try {
      creada = await this.usuarios.crearCuenta(dto, actorDb.id);
    } catch (error) {
      if (error instanceof ConflictoDeRegistro) {
        throw conflicto(error.campo, error.message);
      }
      throw error;
    }

    await this.auditoria.registrar({
      accion: 'USUARIO_CREADO',
      usuarioId: actorDb.id,
      rol: actor.rol,
      entidad: 'usuario',
      entidadId: creada.uuid,
      detalle: { rol: dto.rol },
      ip,
    });
    // Después del commit: el store del enlace busca la cuenta por su uuid.
    this.enviarActivacion(creada.uuid, dto.correo);

    return this.perfil(creada.uuid);
  }

  /** HU29-E1: el listado de cuentas del personal, paginado. */
  listarCuentas(
    filtros: BuscarCuentasDto,
  ): Promise<{ total: number; usuarios: CuentaDePersonal[] }> {
    return this.usuarios.buscarCuentas(
      filtros.buscar || undefined,
      filtros.pagina,
      filtros.porPagina,
    );
  }

  /** HU29-E2: la ficha de una cuenta del personal. */
  async fichaCuenta(uuid: string): Promise<FichaDeCuenta> {
    const ficha = await this.usuarios.fichaCuenta(uuid);
    if (!ficha) {
      throw new NotFoundException('Usuario no encontrado');
    }
    return ficha;
  }

  /** HU27-E6: el perfil y el rol con los que la app arma el menú (HU27-E1). */
  async perfil(uuid: string): Promise<PerfilUsuario> {
    const perfil = await this.usuarios.perfil(uuid);
    if (!perfil) {
      throw new NotFoundException('Usuario no encontrado');
    }
    return perfil;
  }

  /**
   * HU31-E1: desactiva a un funcionario. Cerrar sus sesiones abiertas es el
   * efecto que pide HU27-E3. Sus
   * access tokens vigentes expiran solos en 15 minutos como máximo; ninguna
   * renovación posterior funciona, porque la sesión quedó revocada.
   */
  async desactivar(
    uuid: string,
    actor: UsuarioAutenticado,
    ip?: string,
  ): Promise<void> {
    if (uuid === actor.uuid) {
      throw new BadRequestException('No puede desactivar su propia cuenta');
    }
    const resultado = await this.usuarios.desactivarYRevocarSesiones(uuid);
    if (!resultado) {
      throw new NotFoundException('Usuario no encontrado o ya inactivo');
    }
    const actorDb = await this.usuarios.buscarEstado(actor.uuid);
    await this.auditoria.registrar({
      accion: 'USUARIO_DESACTIVADO',
      usuarioId: actorDb?.id ?? null,
      rol: actor.rol,
      entidad: 'usuario',
      entidadId: uuid,
      detalle: { sesionesRevocadas: resultado.sesionesRevocadas },
      ip,
    });
  }

  private enviarActivacion(uuid: string, correo: string): void {
    this.activacion
      .send({ id: uuid, email: correo })
      .catch((error: unknown) =>
        this.logger.error('Falló el envío del enlace de activación', error),
      );
  }
}
