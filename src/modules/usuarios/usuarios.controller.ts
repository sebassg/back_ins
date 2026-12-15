import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Ip,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import { z } from 'zod';
import { UuidONoEncontradoPipe } from '../../common/uuid-o-no-encontrado.pipe.js';
import { RolPolicy } from '../auth/policies/rol.policy.js';
import {
  buscarCuentasSchema,
  crearCuentaSchema,
  type BuscarCuentasDto,
  type CrearCuentaDto,
} from './dto/usuario.dto.js';
import type {
  CuentaDePersonal,
  FichaDeCuenta,
  PerfilUsuario,
  UsuarioAutenticado,
} from './usuario.types.js';
import { UsuariosService } from './usuarios.service.js';

const uuidUsuario = z.uuid({ message: 'Identificador de usuario inválido' });

@Controller('usuarios')
export class UsuariosController {
  constructor(private readonly usuarios: UsuariosService) {}

  /** HU27-E6: quién soy y con qué rol, para armar el menú (HU27-E1). */
  @Can(RolPolicy, 'autenticado')
  @Get('yo')
  yo(@CurrentUser() usuario: UsuarioAutenticado): Promise<PerfilUsuario> {
    return this.usuarios.perfil(usuario.uuid);
  }

  /**
   * HU28-E1: el personal administrativo abre la cuenta de un docente o de otro
   * administrativo. Responde 201 con el perfil; el enlace de activación sale
   * al correo institucional.
   */
  @Can(RolPolicy, 'administrativo')
  @Post()
  crear(
    @Body({ schema: crearCuentaSchema }) dto: CrearCuentaDto,
    @CurrentUser() actor: UsuarioAutenticado,
    @Ip() ip: string,
  ): Promise<PerfilUsuario> {
    return this.usuarios.crearCuenta(dto, actor, ip);
  }

  /**
   * HU29-E1: las cuentas del personal, filtradas por rol y por estado y con
   * búsqueda por nombre, documento o usuario. HU29-E3: solo el administrativo.
   */
  @Can(RolPolicy, 'administrativo')
  @Get()
  listar(
    @Query({ schema: buscarCuentasSchema }) filtros: BuscarCuentasDto,
  ): Promise<{ total: number; usuarios: CuentaDePersonal[] }> {
    return this.usuarios.listarCuentas(filtros);
  }

  /**
   * HU29-E2: la ficha de una cuenta del personal. Va después de `yo` para que
   * esa ruta no se lea como un identificador.
   */
  @Can(RolPolicy, 'administrativo')
  @Get(':uuid')
  ficha(
    @Param('uuid', new UuidONoEncontradoPipe('Usuario no encontrado'))
    uuid: string,
  ): Promise<FichaDeCuenta> {
    return this.usuarios.fichaCuenta(uuid);
  }

  /** HU31-E1: desactivar un funcionario; cerrar sus sesiones es el efecto de HU27-E3. */
  @Can(RolPolicy, 'administrativo')
  @Patch(':uuid/desactivar')
  @HttpCode(HttpStatus.NO_CONTENT)
  desactivar(
    @Param('uuid', { schema: uuidUsuario }) uuid: string,
    @CurrentUser() actor: UsuarioAutenticado,
    @Ip() ip: string,
  ): Promise<void> {
    return this.usuarios.desactivar(uuid, actor, ip);
  }
}
