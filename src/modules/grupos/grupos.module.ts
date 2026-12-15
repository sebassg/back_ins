import { Module } from '@nestjs/common';
import { AuditoriaModule } from '../auditoria/auditoria.module.js';
import { UsuariosModule } from '../usuarios/usuarios.module.js';
import { CambiosHoraRepository } from './cambios-hora.repository.js';
import { CambiosHoraService } from './cambios-hora.service.js';
import { GruposController } from './grupos.controller.js';
import { HoraSalidaService } from './hora-salida.service.js';
import { GruposRepository } from './grupos.repository.js';
import { GruposService } from './grupos.service.js';

/**
 * Grupos de preescolar con su horario semanal y su docente titular (HU36,
 * HU37, HU38, HU32) y sus cambios puntuales de hora (HU23). Exporta
 * `HoraSalidaService` para que la hora de salida efectiva de un día
 * (HU04–HU06) se lea de un solo lugar.
 */
@Module({
  imports: [AuditoriaModule, UsuariosModule],
  controllers: [GruposController],
  providers: [
    GruposRepository,
    GruposService,
    CambiosHoraRepository,
    CambiosHoraService,
    HoraSalidaService,
  ],
  exports: [GruposRepository, HoraSalidaService],
})
export class GruposModule {}
