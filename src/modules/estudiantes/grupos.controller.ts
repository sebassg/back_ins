import { Controller, Get } from '@nestjs/common';
import { Can } from '@nestjs/authorization';
import { RolPolicy } from '../auth/policies/rol.policy.js';
import type { Grupo } from './estudiante.types.js';
import { EstudiantesService } from './estudiantes.service.js';

/**
 * Los grupos de preescolar, para poder elegir el del estudiante al
 * registrarlo (HU01-E1). Asignar la docente titular es HU32 y cambiar la
 * hora de salida es HU23 (EP05).
 */
@Controller('grupos')
export class GruposController {
  constructor(private readonly estudiantes: EstudiantesService) {}

  /** Lo ve también la docente: necesita su grupo para la portería (HU06). */
  @Can(RolPolicy, 'personal')
  @Get()
  listar(): Promise<Grupo[]> {
    return this.estudiantes.grupos();
  }
}
