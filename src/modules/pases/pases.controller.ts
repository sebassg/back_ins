import { Controller, Get, Header, Ip } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import { RolPolicy } from '../auth/policies/rol.policy.js';
import type { UsuarioAutenticado } from '../usuarios/usuario.types.js';
import type { PaseDeHoy } from './pase.types.js';
import { PasesService } from './pases.service.js';

@Controller('pases')
export class PasesController {
  constructor(private readonly pases: PasesService) {}

  /** HU04-E1, E2, E3, E5: el pase de hoy de cada estudiante a cargo del titular. */
  @Can(RolPolicy, 'acudiente')
  @Get('mios')
  @Header('Cache-Control', 'no-store')
  mios(
    @CurrentUser() actor: UsuarioAutenticado,
    @Ip() ip: string,
  ): Promise<PaseDeHoy[]> {
    return this.pases.mios(actor, ip);
  }
}
