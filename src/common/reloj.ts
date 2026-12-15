import { Global, Injectable, Module } from '@nestjs/common';

/**
 * La hora del servidor. El pase, el plazo de una autorización y la entrega se
 * deciden con ella, nunca con la del dispositivo (HU06). Es un proveedor para
 * que las pruebas puedan fijar el momento.
 */
@Injectable()
export class Reloj {
  ahora(): Date {
    return new Date();
  }
}

@Global()
@Module({ providers: [Reloj], exports: [Reloj] })
export class RelojModule {}
