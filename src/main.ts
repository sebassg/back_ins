import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import helmet from 'helmet';
import { AppModule } from './app.module.js';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);

  // La API va detrás del nginx que sirve el front (location /api/), así que la
  // IP de la conexión es la del contenedor de nginx, no la de la persona. Sin
  // esto Express ignora X-Forwarded-For y los cinco @Ip() de los controladores
  // registrarían siempre la misma IP en `auditoria` e `intento_login`, que es
  // justo lo que RNF-04 necesita poder mostrar.
  //
  // El 1 es el número de proxies de confianza que hay delante: solo nginx.
  // Si se añade otro (Traefik termina el TLS por fuera de esta red), hay que
  // subirlo, porque un valor mayor que la cadena real permitiría a un cliente
  // falsear su IP añadiendo el encabezado a mano.
  app.set('trust proxy', 1);

  app.use(helmet());
  // No hay app.enableCors() y no es un olvido: el cliente web se sirve del
  // mismo origen. nginx publica los estáticos en / y reenvía /api/ a esta API
  // (location /api/ en front_ins/nginx.conf), así que el navegador nunca hace
  // una petición entre dominios y CORS no aplica. Cierra la decisión D-19.
  // Si algún día el front se sirve desde otro host, AHÍ sí hay que habilitarlo,
  // restringido a ese dominio (origin: 'https://…'), nunca con origin: '*'.
  app.setGlobalPrefix('api/v1');
  app.enableShutdownHooks();

  const puerto = process.env.PORT ?? 3000;
  await app.listen(puerto);
  new Logger('Bootstrap').log(
    `API de Retiro Seguro escuchando en http://localhost:${puerto}/api/v1`,
  );
}

await bootstrap();
