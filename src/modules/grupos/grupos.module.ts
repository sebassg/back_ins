import { Module } from '@nestjs/common';
import { AuditoriaModule } from '../auditoria/auditoria.module.js';
import { UsuariosModule } from '../usuarios/usuarios.module.js';
import { GruposController } from './grupos.controller.js';
import { GruposRepository } from './grupos.repository.js';
import { GruposService } from './grupos.service.js';

/**
 * Grupos de preescolar con su horario semanal y su docente titular (HU36,
 * HU37, HU38, HU32). Exporta el repositorio para que la hora de salida
 * efectiva de un día (HU23, HU04–HU06) se lea de un solo lugar.
 */
@Module({
  imports: [AuditoriaModule, UsuariosModule],
  controllers: [GruposController],
  providers: [GruposRepository, GruposService],
  exports: [GruposRepository],
})
export class GruposModule {}
