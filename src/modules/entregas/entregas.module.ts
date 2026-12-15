import { Module } from '@nestjs/common';
import { AuditoriaModule } from '../auditoria/auditoria.module.js';
import { GruposModule } from '../grupos/grupos.module.js';
import { PasesModule } from '../pases/pases.module.js';
import { RestriccionesModule } from '../restricciones/restricciones.module.js';
import { EntregasController } from './entregas.controller.js';
import { EntregasRepository } from './entregas.repository.js';
import { EntregasService } from './entregas.service.js';

/** HU06: validación y entrega en la portería. */
@Module({
  imports: [AuditoriaModule, GruposModule, PasesModule, RestriccionesModule],
  controllers: [EntregasController],
  providers: [EntregasRepository, EntregasService],
})
export class EntregasModule {}
