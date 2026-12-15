import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Ip,
  Param,
  Post,
} from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import { IdONoEncontradoPipe } from '../../common/id-o-no-encontrado.pipe.js';
import { RolPolicy } from '../auth/policies/rol.policy.js';
import { MENSAJE_NO_ENCONTRADO } from '../grupos/grupos.service.js';
import type { UsuarioAutenticado } from '../usuarios/usuario.types.js';
import {
  entregarSchema,
  validarSchema,
  type EntregarDto,
  type ValidarDto,
} from './dto/entrega.dto.js';
import type {
  EntregaRegistrada,
  SalidaDelGrupo,
  Veredicto,
} from './entrega.types.js';
import { EntregasService } from './entregas.service.js';

/** HU06: la portería, solo para docentes. */
@Controller('entregas')
export class EntregasController {
  constructor(private readonly entregas: EntregasService) {}

  /** HU06-E1: solo la titular del grupo. */
  @Can(RolPolicy, 'docente')
  @Get('grupo/:id')
  salida(
    @Param('id', new IdONoEncontradoPipe(MENSAJE_NO_ENCONTRADO)) id: string,
    @CurrentUser() actor: UsuarioAutenticado,
  ): Promise<SalidaDelGrupo> {
    return this.entregas.salida(id, actor);
  }

  /** HU06-E2 a E6, E8: el veredicto, sin registrar la entrega. */
  @Can(RolPolicy, 'docente')
  @Post('validar')
  @HttpCode(HttpStatus.OK)
  validar(
    @Body({ schema: validarSchema }) dto: ValidarDto,
    @CurrentUser() actor: UsuarioAutenticado,
    @Ip() ip: string,
  ): Promise<Veredicto[]> {
    return this.entregas.validar(dto, actor, ip);
  }

  /** HU06-E2, E3: la entrega. */
  @Can(RolPolicy, 'docente')
  @Post()
  entregar(
    @Body({ schema: entregarSchema }) dto: EntregarDto,
    @CurrentUser() actor: UsuarioAutenticado,
    @Ip() ip: string,
  ): Promise<EntregaRegistrada> {
    return this.entregas.entregar(dto, actor, ip);
  }
}
