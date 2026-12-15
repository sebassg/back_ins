import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';

/**
 * RNF-06: el límite de peticiones, con el ThrottlerGuard real. Las otras
 * suites lo sustituyen porque hacen más inicios de sesión por minuto que el
 * límite; esta es la que comprueba que existe. App propia: el contador vive
 * en la memoria del proceso y no se mezcla con el de las otras suites.
 */
describe('Límite de peticiones (e2e)', () => {
  let app: INestApplication;
  const api = () => request(app.getHttpServer());

  beforeAll(async () => {
    const modulo = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = modulo.createNestApplication();
    app.setGlobalPrefix('api/v1');
    await app.init();
  });

  afterAll(async () => {
    await app?.close();
  });

  it('el inicio de sesión admite 10 intentos por minuto; el 11.º es 429', async () => {
    // Un documento que no existe: el rechazo es el 401 genérico y no bloquea
    // ninguna cuenta, así que lo único que cambia al 11.º es el límite.
    const intento = () =>
      api()
        .post('/api/v1/auth/iniciar-sesion')
        .send({ numeroDocumento: '000', contrasena: 'cualquiera' });

    for (let i = 0; i < 10; i++) await intento().expect(401);
    await intento().expect(429);
    // Son once hashes de contraseña seguidos, costosos a propósito: con las
    // demás suites en paralelo, los 5 s por omisión no alcanzan en CI.
  }, 20_000);
});
