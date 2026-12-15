import { Module } from '@nestjs/common';
import { RestriccionesPort, SinRestricciones } from './restricciones.port.js';

@Module({
  providers: [{ provide: RestriccionesPort, useClass: SinRestricciones }],
  exports: [RestriccionesPort],
})
export class RestriccionesModule {}
