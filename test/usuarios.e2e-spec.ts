import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PasswordHasher } from '@nestjs/authentication';
import { InMemoryMailTransport, MailTransport } from '@nestjs/mail';
import { getDataSourceToken } from '@nestjs/typeorm';
import { ThrottlerGuard } from '@nestjs/throttler';
import request from 'supertest';
import type { DataSource } from 'typeorm';
import { AppModule } from '../src/app.module.js';

/**
 * HU28 (crear la cuenta de un docente o de un administrativo) y HU29 (listado
 * y ficha) de punta a punta, contra la MariaDB de docker-compose
 * (npm run db:up && npm run db:install). Cada caso usa documentos nuevos.
 */
describe('Cuentas del personal (e2e)', () => {
  let app: INestApplication;
  let db: DataSource;
  let correos: InMemoryMailTransport;
  let hasher: PasswordHasher;
  let tokenAdmin: string;
  const api = () => request(app.getHttpServer());

  const CLAVE = 'clave-segura-123';
  const documento = () => String(Math.floor(1e9 + Math.random() * 9e9));

  async function crearUsuario(rol: 'ACUDIENTE' | 'DOCENTE' | 'ADMINISTRATIVO') {
    const uuid = randomUUID();
    const numeroDocumento = documento();
    await db.query(
      `INSERT INTO usuario (uuid, numero_documento, nombres, apellidos, correo, rol, estado)
       VALUES (?, ?, 'Prueba', 'E2E', ?, ?, 'ACTIVO')`,
      [uuid, numeroDocumento, `${numeroDocumento}@prueba.edu.co`, rol],
    );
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

  /** El cuerpo de HU28-E1, con documento, correo y usuario nuevos. */
  function cuenta(cambios: Record<string, unknown> = {}) {
    const doc = documento();
    return {
      numeroDocumento: doc,
      nombres: 'Liliana',
      apellidos: `Gaviria${doc.slice(-4)}`,
      correo: `docente-${doc}@iestebanochoa.edu.co`,
      usuarioInstitucional: `LGaviria${doc.slice(-5)}`,
      telefono: '3104552018',
      rol: 'DOCENTE',
      ...cambios,
    };
  }

  const crearCuenta = (cuerpo: object, token = tokenAdmin) =>
    api()
      .post('/api/v1/usuarios')
      .set('Authorization', `Bearer ${token}`)
      .send(cuerpo);

  async function tokenDelCorreo(correo: string): Promise<string> {
    const enviado = await vi.waitFor(() => {
      const mail = correos.find({ to: correo });
      if (!mail) throw new Error(`sin correo para ${correo}`);
      return mail;
    });
    return enviado.link(/token=/).searchParams.get('token')!;
  }

  beforeAll(async () => {
    const modulo = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(ThrottlerGuard)
      .useValue({ canActivate: () => true })
      .compile();
    app = modulo.createNestApplication();
    app.setGlobalPrefix('api/v1');
    await app.init();
    db = app.get<DataSource>(getDataSourceToken());
    correos = app.get(MailTransport) as InMemoryMailTransport;
    hasher = app.get(PasswordHasher);
    tokenAdmin = (await crearUsuario('ADMINISTRATIVO')).accessToken;
  });

  afterAll(async () => {
    await app?.close();
  });

  it('HU28-E1: crea la cuenta de una docente, que la activa y entra con su usuario institucional', async () => {
    const cuerpo = cuenta();

    const { body: perfil } = await crearCuenta(cuerpo).expect(201);

    expect(perfil).toMatchObject({
      rol: 'DOCENTE',
      estado: 'PENDIENTE_ACTIVACION',
      usuarioInstitucional: cuerpo.usuarioInstitucional.toLowerCase(),
      correo: cuerpo.correo,
    });

    // RN-S02: nadie conoce su contraseña; la define con el enlace (HU33-E1).
    const token = await tokenDelCorreo(cuerpo.correo);
    await api()
      .post('/api/v1/auth/activar')
      .send({ token, contrasena: CLAVE })
      .expect(204);

    // Una sola puerta: entra con su usuario, sin importar las mayúsculas.
    const { body: sesion } = await api()
      .post('/api/v1/auth/iniciar-sesion')
      .send({
        numeroDocumento: cuerpo.usuarioInstitucional.toUpperCase(),
        contrasena: CLAVE,
      })
      .expect(200);
    expect(sesion.usuario.rol).toBe('DOCENTE');

    // Y también con su documento.
    await api()
      .post('/api/v1/auth/iniciar-sesion')
      .send({ numeroDocumento: cuerpo.numeroDocumento, contrasena: CLAVE })
      .expect(200);

    // RNF-04: quedó en la bitácora con el rol de la cuenta creada.
    const [auditado] = await db.query(
      `SELECT detalle FROM auditoria
        WHERE accion = 'USUARIO_CREADO' AND entidad_id = ?`,
      [perfil.uuid],
    );
    const detalle =
      typeof auditado.detalle === 'string'
        ? JSON.parse(auditado.detalle)
        : auditado.detalle;
    expect(detalle).toEqual({ rol: 'DOCENTE' });
  });

  it('HU28-E1: también crea cuentas de personal administrativo', async () => {
    const { body } = await crearCuenta(
      cuenta({ rol: 'ADMINISTRATIVO' }),
    ).expect(201);
    expect(body.rol).toBe('ADMINISTRATIVO');
  });

  it('HU28-E2: rechaza un usuario institucional de solo dígitos', async () => {
    const { body } = await crearCuenta(
      cuenta({ usuarioInstitucional: '43512778' }),
    ).expect(400);
    expect(body.message).toContain(
      'usuarioInstitucional: El usuario institucional debe contener al menos una letra',
    );
  });

  it('no permite crear acudientes por aquí (los crea HU01)', async () => {
    await crearCuenta(cuenta({ rol: 'ACUDIENTE' })).expect(400);
  });

  it.each(['numeroDocumento', 'correo', 'usuarioInstitucional'] as const)(
    'HU28-E3: %s ya registrado responde 409 con el campo',
    async (campo) => {
      const primera = cuenta();
      await crearCuenta(primera).expect(201);

      const { body } = await crearCuenta(
        cuenta({ [campo]: primera[campo] }),
      ).expect(409);
      expect(body.campo).toBe(campo);
    },
  );

  it('HU28-E3: el usuario institucional no puede ser el documento de otra persona', async () => {
    const otro = await crearUsuario('ACUDIENTE');
    // Un documento CE o PA puede tener letras; aquí basta con uno cualquiera.
    await db.query(`UPDATE usuario SET numero_documento = ? WHERE uuid = ?`, [
      `ce${otro.numeroDocumento}`.slice(0, 20),
      otro.uuid,
    ]);

    const { body } = await crearCuenta(
      cuenta({
        usuarioInstitucional: `ce${otro.numeroDocumento}`.slice(0, 20),
      }),
    ).expect(409);
    expect(body.campo).toBe('usuarioInstitucional');
  });

  it('HU27-E2: un docente o un acudiente no pueden crear cuentas', async () => {
    for (const rol of ['DOCENTE', 'ACUDIENTE'] as const) {
      const { accessToken } = await crearUsuario(rol);
      await crearCuenta(cuenta(), accessToken).expect(403);
    }
  });

  it('HU29-E1 y E2: la cuenta aparece en el listado y su ficha dice quién la creó y que falta activarla', async () => {
    const cuerpo = cuenta();
    const { body: perfil } = await crearCuenta(cuerpo).expect(201);

    const { body: listado } = await api()
      .get('/api/v1/usuarios')
      .query({ buscar: cuerpo.numeroDocumento })
      .set('Authorization', `Bearer ${tokenAdmin}`)
      .expect(200);
    expect(listado.total).toBe(1);
    expect(listado.usuarios[0]).toMatchObject({
      uuid: perfil.uuid,
      rol: 'DOCENTE',
      estado: 'PENDIENTE_ACTIVACION',
    });
    expect(listado.usuarios[0]).not.toHaveProperty('hashContrasena');

    const { body: ficha } = await api()
      .get(`/api/v1/usuarios/${perfil.uuid}`)
      .set('Authorization', `Bearer ${tokenAdmin}`)
      .expect(200);
    expect(ficha).toMatchObject({
      uuid: perfil.uuid,
      activada: false,
      creadoPor: 'Prueba E2E',
    });
  });

  it('HU29-E1 y E2: filtra por rol y por estado, combinados con la búsqueda, y trae el último ingreso', async () => {
    // Un apellido común y único aísla estas cuentas de las demás de la base.
    const apellidos = `Filtro${documento()}`;
    const docente = cuenta({ apellidos });
    const administrativo = cuenta({ apellidos, rol: 'ADMINISTRATIVO' });
    const { body: activa } = await crearCuenta(docente).expect(201);
    const { body: pendiente } = await crearCuenta(cuenta({ apellidos })).expect(
      201,
    );
    const { body: admin } = await crearCuenta(administrativo).expect(201);
    await api()
      .post('/api/v1/auth/activar')
      .send({ token: await tokenDelCorreo(docente.correo), contrasena: CLAVE })
      .expect(204);
    const antes = Date.now();
    await api()
      .post('/api/v1/auth/iniciar-sesion')
      .send({ numeroDocumento: docente.numeroDocumento, contrasena: CLAVE })
      .expect(200);

    const listar = async (filtros: Record<string, string>) => {
      const { body } = await api()
        .get('/api/v1/usuarios')
        .query({ buscar: apellidos, ...filtros })
        .set('Authorization', `Bearer ${tokenAdmin}`)
        .expect(200);
      const usuarios = body.usuarios as {
        uuid: string;
        ultimoIngreso: string | null;
      }[];
      expect(body.total).toBe(usuarios.length);
      return usuarios;
    };
    const uuids = async (filtros: Record<string, string>) =>
      new Set((await listar(filtros)).map((u) => u.uuid));

    expect(await uuids({})).toEqual(
      new Set([activa.uuid, pendiente.uuid, admin.uuid]),
    );
    expect(await uuids({ rol: 'DOCENTE' })).toEqual(
      new Set([activa.uuid, pendiente.uuid]),
    );
    expect(await uuids({ estado: 'PENDIENTE_ACTIVACION' })).toEqual(
      new Set([pendiente.uuid, admin.uuid]),
    );
    expect(
      await uuids({ rol: 'DOCENTE', estado: 'PENDIENTE_ACTIVACION' }),
    ).toEqual(new Set([pendiente.uuid]));
    expect(await uuids({ estado: 'INACTIVO' })).toEqual(new Set());

    const [conIngreso] = await listar({ estado: 'ACTIVO' });
    const ingreso = Date.parse(conIngreso.ultimoIngreso!);
    expect(Math.abs(ingreso - antes)).toBeLessThan(60_000);
    const [sinIngreso] = await listar({ rol: 'ADMINISTRATIVO' });
    expect(sinIngreso.ultimoIngreso).toBeNull();

    const { body: ficha } = await api()
      .get(`/api/v1/usuarios/${activa.uuid}`)
      .set('Authorization', `Bearer ${tokenAdmin}`)
      .expect(200);
    expect(ficha.ultimoIngreso).toBe(conIngreso.ultimoIngreso);
  });

  it('HU29-E1: un filtro que no existe responde 400', async () => {
    for (const filtro of [{ rol: 'ACUDIENTE' }, { estado: 'BLOQUEADO' }]) {
      await api()
        .get('/api/v1/usuarios')
        .query(filtro)
        .set('Authorization', `Bearer ${tokenAdmin}`)
        .expect(400);
    }
  });

  it('HU29-E3: un docente o un acudiente no pueden ver el listado ni una ficha', async () => {
    for (const rol of ['DOCENTE', 'ACUDIENTE'] as const) {
      const { uuid, accessToken } = await crearUsuario(rol);
      for (const ruta of ['/api/v1/usuarios', `/api/v1/usuarios/${uuid}`]) {
        await api()
          .get(ruta)
          .set('Authorization', `Bearer ${accessToken}`)
          .expect(403);
      }
    }
  });

  it('HU29-E2: un identificador que no es de una cuenta del personal responde 404', async () => {
    const acudiente = await crearUsuario('ACUDIENTE');
    for (const id of [acudiente.uuid, randomUUID(), 'no-es-un-uuid']) {
      const { body } = await api()
        .get(`/api/v1/usuarios/${id}`)
        .set('Authorization', `Bearer ${tokenAdmin}`)
        .expect(404);
      expect(body.message).toBe('Usuario no encontrado');
    }
  });

  it('GET usuarios/yo sigue respondiendo el perfil propio (no lo captura :uuid)', async () => {
    const { body } = await api()
      .get('/api/v1/usuarios/yo')
      .set('Authorization', `Bearer ${tokenAdmin}`)
      .expect(200);
    expect(body.rol).toBe('ADMINISTRATIVO');
  });
});
