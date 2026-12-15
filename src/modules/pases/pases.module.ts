import { Module } from '@nestjs/common';
import { AuditoriaModule } from '../auditoria/auditoria.module.js';
import { GruposModule } from '../grupos/grupos.module.js';
import { RestriccionesModule } from '../restricciones/restricciones.module.js';
import { AutorizacionesController } from './autorizaciones.controller.js';
import { AutorizacionesRepository } from './autorizaciones.repository.js';
import { AutorizacionesService } from './autorizaciones.service.js';
import { CodigoPaseService } from './codigo-pase.service.js';
import { PasesController } from './pases.controller.js';
import { PasesRepository } from './pases.repository.js';
import { PasesService } from './pases.service.js';

/** El pase del titular (HU04) y la autorización a un tercero (HU05). */
@Module({
  imports: [AuditoriaModule, GruposModule, RestriccionesModule],
  controllers: [PasesController, AutorizacionesController],
  providers: [
    PasesRepository,
    PasesService,
    CodigoPaseService,
    AutorizacionesRepository,
    AutorizacionesService,
  ],
  exports: [PasesRepository, PasesService, CodigoPaseService],
})
export class PasesModule {}
