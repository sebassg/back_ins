import { createHmac, timingSafeEqual } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../../config/env.validation.js';

const PREFIJO = 'RS1';
const FORMA =
  /^RS1\.([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.([A-Za-z0-9_-]{22})$/;

/**
 * El contenido del QR (HU04, RNF-02): el identificador aleatorio del pase y
 * una firma de 128 bits. No lleva datos del menor, no se puede adivinar y no
 * se guarda: quien lea la base de datos no puede fabricar uno.
 */
@Injectable()
export class CodigoPaseService {
  private readonly clave: Buffer;

  constructor(config: ConfigService<Env, true>) {
    // Clave propia, derivada: la del JWT nunca firma otra cosa directamente.
    this.clave = createHmac('sha256', config.get('JWT_SECRET', { infer: true }))
      .update('pase-qr-v1')
      .digest();
  }

  para(uuid: string): string {
    return `${PREFIJO}.${uuid}.${this.firma(uuid).toString('base64url')}`;
  }

  /** El `uuid` del pase si el código es auténtico; si no, `null`. */
  leer(codigo: string): string | null {
    const partes = FORMA.exec(codigo.trim());
    if (!partes) {
      return null;
    }
    const recibida = Buffer.from(partes[2], 'base64url');
    const esperada = this.firma(partes[1]);
    return recibida.length === esperada.length &&
      timingSafeEqual(recibida, esperada)
      ? partes[1]
      : null;
  }

  private firma(uuid: string): Buffer {
    return createHmac('sha256', this.clave)
      .update(uuid)
      .digest()
      .subarray(0, 16);
  }
}
