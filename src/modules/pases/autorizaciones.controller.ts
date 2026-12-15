import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  Ip,
  Param,
  Post,
  Query,
} from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import { UuidONoEncontradoPipe } from '../../common/uuid-o-no-encontrado.pipe.js';
import { RolPolicy } from '../auth/policies/rol.policy.js';
import type { UsuarioAutenticado } from '../usuarios/usuario.types.js';
import {
  AutorizacionesService,
  type ResultadoConAviso,
} from './autorizaciones.service.js';
import {
  registrarAutorizacionSchema,
  ventanaSchema,
  type RegistrarAutorizacionDto,
  type VentanaDto,
} from './dto/autorizacion.dto.js';
import type { Autorizacion, PaseDeTercero, Ventana } from './pase.types.js';

const uuidAutorizacion = new UuidONoEncontradoPipe(
  'Esa autorización no existe',
);

/** HU05: solo el acudiente titular, y solo sobre lo suyo (RN-S26). */
@Controller('autorizaciones')
export class AutorizacionesController {
  constructor(private readonly autorizaciones: AutorizacionesService) {}

  /** HU05-E2. */
  @Can(RolPolicy, 'acudiente')
  @Get('ventana')
  ventana(
    @Query({ schema: ventanaSchema }) { estudianteUuid }: VentanaDto,
    @CurrentUser() actor: UsuarioAutenticado,
  ): Promise<Ventana> {
    return this.autorizaciones.ventana(estudianteUuid, actor);
  }

  /** HU05-E1, E5. */
  @Can(RolPolicy, 'acudiente')
  @Post()
  registrar(
    @Body({ schema: registrarAutorizacionSchema })
    dto: RegistrarAutorizacionDto,
    @CurrentUser() actor: UsuarioAutenticado,
    @Ip() ip: string,
  ): Promise<ResultadoConAviso> {
    return this.autorizaciones.registrar(dto, actor, ip);
  }

  /** HU05-E7. */
  @Can(RolPolicy, 'acudiente')
  @Get('mias')
  mias(@CurrentUser() actor: UsuarioAutenticado): Promise<Autorizacion[]> {
    return this.autorizaciones.mias(actor);
  }

  /** HU05-E4. */
  @Can(RolPolicy, 'acudiente')
  @Get(':uuid/pase')
  @Header('Cache-Control', 'no-store')
  pase(
    @Param('uuid', uuidAutorizacion) uuid: string,
    @CurrentUser() actor: UsuarioAutenticado,
  ): Promise<PaseDeTercero> {
    return this.autorizaciones.pase(uuid, actor);
  }

  /** HU05-E7. */
  @Can(RolPolicy, 'acudiente')
  @Delete(':uuid')
  cancelar(
    @Param('uuid', uuidAutorizacion) uuid: string,
    @CurrentUser() actor: UsuarioAutenticado,
    @Ip() ip: string,
  ): Promise<ResultadoConAviso> {
    return this.autorizaciones.cancelar(uuid, actor, ip);
  }
}
