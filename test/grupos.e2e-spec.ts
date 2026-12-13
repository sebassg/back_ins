import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PasswordHasher } from '@nestjs/authentication';
import { getDataSourceToken } from '@nestjs/typeorm';
import { ThrottlerGuard } from '@nestjs/throttler';
import request from 'supertest';
import type { DataSource } from 'typeorm';
import { AppModule } from '../src/app.module.js';
import { hoyLocal, sumarDias } from '../src/common/fecha-local.js';

/**
 * HU36 (crear), HU37 (consultar), HU38 (editar) y HU32 (docente titular) de
 * punta a punta, contra la MariaDB de docker-compose
 * (npm run db:up && npm run db:install). Cada caso usa nombres nuevos.
 */
describe('Grupos (e2e)', () => {
  let app: INestApplication;
  let db: DataSource;
  let hasher: PasswordHasher;
  let tokenAdmin: string;
  const api = () => request(app.getHttpServer());

  const CLAVE = 'clave-segura-123';
  const documento = () => String(Math.floor(1e9 + Math.random() * 9e9));
  const nombreNuevo = () => `Jardín E2E ${documento().slice(-6)}`;

  async function crearUsuario(
    rol: 'ACUDIENTE' | 'DOCENTE' | 'ADMINISTRATIVO',
    estado: 'ACTIVO' | 'INACTIVO' = 'ACTIVO',
  ) {
    const uuid = randomUUID();
    const numeroDocumento = documento();
    await db.query(
      `INSERT INTO usuario (uuid, numero_documento, nombres, apellidos, correo, rol, estado)
       VALUES (?, ?, 'Prueba', 'E2E', ?, ?, ?)`,
      [uuid, numeroDocumento, `${numeroDocumento}@prueba.edu.co`, rol, estado],
    );
    if (estado !== 'ACTIVO') {
      return { uuid, numeroDocumento, accessToken: '' };
    }
    await db.query(
      `INSERT INTO credencial (usuario_id, hash_contrasena)
       SELECT id, ? FROM usuario WHERE uuid = ?`,
      [await hasher.hash(CLAVE), uuid],
    );
    const { body } = await api()
      .post('/api/v1/auth/iniciar-sesion')
      .send({ numeroDocumento, contrasena: CLAVE })
      .expect(200);
    return { uuid, numeroDocumento, accessToken: body.accessToken as string };
  }

  /** L–J a las 12:00 y el viernes a las 11:00, como en el diseño (F6). */
  const HORARIO = [
    { dia: 1, hora: '12:00' },
    { dia: 2, hora: '12:00' },
    { dia: 3, hora: '12:00' },
    { dia: 4, hora: '12:00' },
    { dia: 5, hora: '11:00' },
  ];

  const crearGrupo = (cuerpo: object, token = tokenAdmin) =>
    api()
      .post('/api/v1/grupos')
      .set('Authorization', `Bearer ${token}`)
      .send(cuerpo);

  beforeAll(async () => {
    const modulo = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(ThrottlerGuard)
      .useValue({ canActivate: () => true })
      .compile();
    app = modulo.createNestApplication();
    app.setGlobalPrefix('api/v1');
    await app.init();
    db = app.get<DataSource>(getDataSourceToken());
    hasher = app.get(PasswordHasher);
    tokenAdmin = (await crearUsuario('ADMINISTRATIVO')).accessToken;
  });

  afterAll(async () => {
    await app?.close();
  });

  it('HU36-E1 y HU37-E1, E2: crea el grupo con su horario y aparece en el listado y en su detalle', async () => {
    const nombre = nombreNuevo();
    const { body: creado } = await crearGrupo({
      nombre: `  ${nombre.replace(' ', '   ')} `,
      horario: HORARIO,
    }).expect(201);

    expect(creado.nombre).toBe(nombre);
    expect(creado.horarioResumido).toBe('L–J 12:00 · V 11:00');
    expect(creado.horaSalida).toBe('12:00');
    expect(creado.docente).toBeNull();
    expect(creado.estudiantes).toBe(0);
    expect(creado.historial[0].accion).toBe('GRUPO_CREADO');

    const { body: lista } = await api()
      .get('/api/v1/grupos')
      .set('Authorization', `Bearer ${tokenAdmin}`)
      .expect(200);
    const enLista = lista.find((g: { id: string }) => g.id === creado.id);
    expect(enLista.horarioResumido).toBe('L–J 12:00 · V 11:00');
    const nombres = lista.map((g: { nombre: string }) => g.nombre);
    expect(nombres).toEqual(
      [...nombres].sort((a, b) => a.localeCompare(b, 'es')),
    );

    const { body: detalle } = await api()
      .get(`/api/v1/grupos/${creado.id}`)
      .set('Authorization', `Bearer ${tokenAdmin}`)
      .expect(200);
    expect(detalle.horario).toEqual(HORARIO);
    expect(detalle.listaEstudiantes).toEqual([]);
  });

  it('HU36-E2: rechaza un nombre en uso aunque cambien las mayúsculas', async () => {
    const nombre = nombreNuevo();
    await crearGrupo({ nombre, horario: HORARIO }).expect(201);

    const { body } = await crearGrupo({
      nombre: nombre.toUpperCase(),
      horario: HORARIO,
    }).expect(409);
    expect(body).toMatchObject({
      campo: 'nombre',
      message: 'Ya hay un grupo con ese nombre',
    });
  });

  it('HU36-E3: sin días de clase, o con un día sin hora, no guarda el grupo', async () => {
    const nombre = nombreNuevo();
    await crearGrupo({ nombre, horario: [] }).expect(400);

    const { body } = await crearGrupo({
      nombre,
      horario: [{ dia: 1, hora: '12:00' }, { dia: 3, hora: '' }, { dia: 5 }],
    }).expect(400);
    expect(body).toMatchObject({
      message: 'Indica la hora de salida del día',
      dias: [3, 5],
    });

    const [fila] = await db.query(
      'SELECT COUNT(*) AS n FROM grupo WHERE nombre = ?',
      [nombre],
    );
    expect(Number(fila.n)).toBe(0);
  });

  it('HU38-E1: corrige el nombre, que sigue siendo único, y queda en el historial', async () => {
    const otro = nombreNuevo();
    await crearGrupo({ nombre: otro, horario: HORARIO }).expect(201);
    const { body: grupo } = await crearGrupo({
      nombre: nombreNuevo(),
      horario: HORARIO,
    }).expect(201);

    await api()
      .patch(`/api/v1/grupos/${grupo.id}`)
      .set('Authorization', `Bearer ${tokenAdmin}`)
      .send({ nombre: otro })
      .expect(409);

    const nuevo = nombreNuevo();
    const { body } = await api()
      .patch(`/api/v1/grupos/${grupo.id}`)
      .set('Authorization', `Bearer ${tokenAdmin}`)
      .send({ nombre: nuevo })
      .expect(200);
    expect(body.nombre).toBe(nuevo);
    expect(body.historial[0]).toMatchObject({
      accion: 'GRUPO_ACTUALIZADO',
      autor: 'Prueba E2E',
      detalle: { campo: 'nombre', anterior: grupo.nombre, nuevo },
    });
  });

  it('HU38-E2: el horario nuevo rige desde mañana; hoy conserva el anterior', async () => {
    const { body: grupo } = await crearGrupo({
      nombre: nombreNuevo(),
      horario: HORARIO,
    }).expect(201);
    const nuevo = [
      { dia: 1, hora: '11:30' },
      { dia: 2, hora: '11:30' },
      { dia: 3, hora: '11:30' },
    ];

    const { body } = await api()
      .put(`/api/v1/grupos/${grupo.id}/horario`)
      .set('Authorization', `Bearer ${tokenAdmin}`)
      .send({ horario: nuevo })
      .expect(200);

    expect(body.horario).toEqual(HORARIO);
    expect(body.horarioProgramado.horario).toEqual(nuevo);
    expect(body.horarioProgramado.vigenteDesde).toBe(sumarDias(hoyLocal(), 1));
    expect(body.historial[0]).toMatchObject({
      accion: 'HORARIO_GRUPO_ACTUALIZADO',
      detalle: { anterior: 'L–J 12:00 · V 11:00', nuevo: 'L–M 11:30' },
    });

    // Volver a mandar el mismo horario no es un cambio.
    await api()
      .put(`/api/v1/grupos/${grupo.id}/horario`)
      .set('Authorization', `Bearer ${tokenAdmin}`)
      .send({ horario: nuevo })
      .expect(400);
  });

  it('HU32-E1, E3: asigna la titular, la releva y el relevo queda en el historial', async () => {
    const primera = await crearUsuario('DOCENTE');
    const segunda = await crearUsuario('DOCENTE');
    const { body: grupo } = await crearGrupo({
      nombre: nombreNuevo(),
      horario: HORARIO,
      docenteUuid: primera.uuid,
    }).expect(201);
    expect(grupo.docente.uuid).toBe(primera.uuid);

    const { body } = await api()
      .patch(`/api/v1/grupos/${grupo.id}/docente`)
      .set('Authorization', `Bearer ${tokenAdmin}`)
      .send({ docenteUuid: segunda.uuid })
      .expect(200);
    expect(body.docente.uuid).toBe(segunda.uuid);
    expect(body.historial[0]).toMatchObject({
      accion: 'GRUPO_DOCENTE_ASIGNADA',
      detalle: { anterior: primera.uuid, nueva: segunda.uuid },
    });
  });

  it('HU32-E2: solo una cuenta docente activa puede ser titular', async () => {
    const { body: grupo } = await crearGrupo({
      nombre: nombreNuevo(),
      horario: HORARIO,
    }).expect(201);
    const acudiente = await crearUsuario('ACUDIENTE');
    const inactiva = await crearUsuario('DOCENTE', 'INACTIVO');

    for (const docenteUuid of [acudiente.uuid, inactiva.uuid, randomUUID()]) {
      const { body } = await api()
        .patch(`/api/v1/grupos/${grupo.id}/docente`)
        .set('Authorization', `Bearer ${tokenAdmin}`)
        .send({ docenteUuid })
        .expect(400);
      expect(body).toMatchObject({
        campo: 'docenteUuid',
        message: 'La titular de un grupo debe ser una cuenta docente activa',
      });
    }
  });

  it('HU37-E4: la docente ve solo sus grupos, en modo lectura', async () => {
    const docente = await crearUsuario('DOCENTE');
    const { body: suyo } = await crearGrupo({
      nombre: nombreNuevo(),
      horario: HORARIO,
      docenteUuid: docente.uuid,
    }).expect(201);
    const { body: ajeno } = await crearGrupo({
      nombre: nombreNuevo(),
      horario: HORARIO,
    }).expect(201);
    const comoDocente = (r: request.Test) =>
      r.set('Authorization', `Bearer ${docente.accessToken}`);

    const { body: lista } = await comoDocente(
      api().get('/api/v1/grupos'),
    ).expect(200);
    expect(lista.map((g: { id: string }) => g.id)).toEqual([suyo.id]);

    await comoDocente(api().get(`/api/v1/grupos/${suyo.id}`)).expect(200);
    await comoDocente(api().get(`/api/v1/grupos/${ajeno.id}`)).expect(403);

    await comoDocente(api().post('/api/v1/grupos'))
      .send({ nombre: nombreNuevo(), horario: HORARIO })
      .expect(403);
    await comoDocente(api().patch(`/api/v1/grupos/${suyo.id}`))
      .send({ nombre: nombreNuevo() })
      .expect(403);
    await comoDocente(api().put(`/api/v1/grupos/${suyo.id}/horario`))
      .send({ horario: HORARIO })
      .expect(403);
  });

  it('un identificador mal formado o inexistente responde 404', async () => {
    for (const id of ['abc', '0', '999999999999']) {
      const { body } = await api()
        .get(`/api/v1/grupos/${id}`)
        .set('Authorization', `Bearer ${tokenAdmin}`)
        .expect(404);
      expect(body.message).toBe('El grupo seleccionado no existe');
    }
  });

  it('un acudiente no llega a los grupos y sin token tampoco', async () => {
    const acudiente = await crearUsuario('ACUDIENTE');
    await api()
      .get('/api/v1/grupos')
      .set('Authorization', `Bearer ${acudiente.accessToken}`)
      .expect(403);
    await api().get('/api/v1/grupos').expect(401);
  });
});
