import {
  Controller,
  ForbiddenException,
  Get,
  type INestApplication,
  Param,
} from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { AuthorizationError } from '@nestjs/authorization';
import request from 'supertest';
import {
  AccesoDenegadoFilter,
  MENSAJE_SIN_PERMISO,
} from './acceso-denegado.filter.js';
import { UuidONoEncontradoPipe } from './uuid-o-no-encontrado.pipe.js';

@Controller()
class PruebaController {
  @Get('politica')
  politica(): never {
    // Lo que hace @nestjs/authorization al negar sobre HTTP.
    throw new ForbiddenException(undefined, {
      cause: new AuthorizationError('forbidden', 'RolPolicy', 'administrativo'),
    });
  }

  @Get('propio')
  propio(): never {
    throw new ForbiddenException('Un 403 con su propio mensaje');
  }

  @Get('recurso/:uuid')
  recurso(
    @Param('uuid', new UuidONoEncontradoPipe('Recurso no encontrado'))
    uuid: string,
  ) {
    return { uuid };
  }
}

describe('AccesoDenegadoFilter y UuidONoEncontradoPipe', () => {
  let app: INestApplication;

  beforeAll(async () => {
    const modulo = await Test.createTestingModule({
      controllers: [PruebaController],
      providers: [{ provide: APP_FILTER, useClass: AccesoDenegadoFilter }],
    }).compile();
    app = modulo.createNestApplication();
    await app.init();
  });

  afterAll(async () => {
    await app?.close();
  });

  it('HU27-E2: un 403 de una política responde con el mensaje del backlog', async () => {
    const { body } = await request(app.getHttpServer())
      .get('/politica')
      .expect(403);
    expect(body.message).toBe(MENSAJE_SIN_PERMISO);
  });

  it('un 403 que no viene de una política conserva su mensaje', async () => {
    const { body } = await request(app.getHttpServer())
      .get('/propio')
      .expect(403);
    expect(body.message).toBe('Un 403 con su propio mensaje');
  });

  it('HU02-E3: un identificador mal formado es 404 con el mensaje de «no existe»', async () => {
    const { body } = await request(app.getHttpServer())
      .get('/recurso/no-es-uuid')
      .expect(404);
    expect(body.message).toBe('Recurso no encontrado');
    const uuid = '0f8fad5b-d9cb-469f-a165-70867728950e';
    await request(app.getHttpServer())
      .get(`/recurso/${uuid}`)
      .expect(200, { uuid });
  });
});
