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
import { hoyLocal, sumarDias } from '../src/common/fecha-local.js';
import { diaDeSemana } from '../src/modules/grupos/hora-salida.service.js';

/**
 * HU23 (cambio puntual de la hora de salida) de punta a punta, contra la
 * MariaDB de docker-compose (npm run db:up && npm run db:install).
 */
describe('Cambio puntual de la hora de salida (e2e)', () => {
  let app: INestApplication;
  let db: DataSource;
  let hasher: PasswordHasher;
  let correos: InMemoryMailTransport;
  let tokenAdmin: string;
  const api = () => request(app.getHttpServer());

  const CLAVE = 'clave-segura-123';
  const documento = () => String(Math.floor(1e9 + Math.random() * 9e9));
  /** Lunes a jueves a las 12:00, viernes a las 11:00. */
  const HORARIO = [1, 2, 3, 4, 5].map((dia) => ({ dia, hora: dia === 5 ? '11:00' : '12:00' }));

  /** Las próximas fechas, desde mañana, que caen en esos días de la semana. */
  function proximas(dias: number[], cuantas = 1): string[] {
    const fechas: string[] = [];
    for (let i = 1; fechas.length < cuantas; i++) {
      const fecha = sumarDias(hoyLocal(), i);
      if (dias.includes(diaDeSemana(fecha))) fechas.push(fecha);
    }
    return fechas;
  }

  async function crearUsuario(rol: 'ACUDIENTE' | 'DOCENTE' | 'ADMINISTRATIVO') {
    const uuid = randomUUID();
    const numeroDocumento = documento();
    const correo = `${numeroDocumento}@prueba.edu.co`;
    await db.query(
      `INSERT INTO usuario (uuid, numero_documento, nombres, apellidos, correo, rol, estado)
       VALUES (?, ?, 'Prueba', 'E2E', ?, ?, 'ACTIVO')`,
      [uuid, numeroDocumento, correo, rol],
    );
    await db.query(
      `INSERT INTO credencial (usuario_id, hash_contrasena) SELECT id, ? FROM usuario WHERE uuid = ?`,
      [await hasher.hash(CLAVE), uuid],
    );
    const { body } = await api()
      .post('/api/v1/auth/iniciar-sesion')
      .send({ numeroDocumento, contrasena: CLAVE })
      .expect(200);
    return { uuid, correo, accessToken: body.accessToken as string };
  }

  /** Un grupo con su titular y un estudiante con su acudiente. */
  async function crearGrupo() {
    const titular = await crearUsuario('DOCENTE');
    const { body: grupo } = await api()
      .post('/api/v1/grupos')
      .set('Authorization', `Bearer ${tokenAdmin}`)
      .send({ nombre: `Hora E2E ${documento().slice(-6)}`, horario: HORARIO, docenteUuid: titular.uuid })
      .expect(201);
    const acudiente = await crearUsuario('ACUDIENTE');
    await db.query(
      `INSERT INTO estudiante (uuid, numero_documento, nombres, apellidos, grupo_id)
       VALUES (?, ?, 'Niña', 'E2E', ?)`,
      [randomUUID(), documento(), grupo.id],
    );
    await db.query(
      `INSERT INTO acudiente_estudiante (estudiante_id, usuario_id, parentesco, titular)
       SELECT e.id, u.id, 'MADRE', TRUE FROM estudiante e, usuario u
        WHERE e.grupo_id = ? AND u.uuid = ?`,
      [grupo.id, acudiente.uuid],
    );
    return { grupo: grupo as { id: string; nombre: string }, titular, acudiente };
  }

  const cambiar = (grupoId: string, cuerpo: object, token = tokenAdmin) =>
    api()
      .post(`/api/v1/grupos/${grupoId}/cambios-hora`)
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
    correos = app.get(MailTransport) as InMemoryMailTransport;
    tokenAdmin = (await crearUsuario('ADMINISTRATIVO')).accessToken;
  });

  afterAll(async () => {
    await app?.close();
  });

  it('HU23-E1: la titular cambia la hora de unos días, solo esos días, y avisa a las familias', async () => {
    const { grupo, titular, acudiente } = await crearGrupo();
    const [jueves] = proximas([4]);
    const [viernes] = proximas([5]);
    correos.clear();

    const { body } = await cambiar(
      grupo.id,
      { fechas: [viernes, jueves], hora: '10:00', motivo: 'FESTIVIDAD' },
      titular.accessToken,
    ).expect(201);

    expect(body.dias).toEqual(
      [
        { fecha: jueves, horaAnterior: '12:00', hora: '10:00' },
        { fecha: viernes, horaAnterior: '11:00', hora: '10:00' },
      ].sort((a, b) => a.fecha.localeCompare(b.fecha)),
    );
    expect(body.avisados).toBeGreaterThanOrEqual(2);
    correos.assertSent({ to: acudiente.correo, subject: `Cambio en la hora de salida de ${grupo.nombre}` });
    correos.assertSent({ to: titular.correo });

    const { body: detalle } = await api()
      .get(`/api/v1/grupos/${grupo.id}`)
      .set('Authorization', `Bearer ${tokenAdmin}`)
      .expect(200);
    expect(detalle.proximosCambios.map((c: { fecha: string; hora: string }) => [c.fecha, c.hora])).toEqual(
      [jueves, viernes].sort().map((f) => [f, '10:00']),
    );
    // El horario semanal no se toca (RN-S54).
    expect(detalle.horario).toEqual(HORARIO);
    const acciones = detalle.historial.map((h: { accion: string }) => h.accion);
    expect(acciones).toContain('HORA_SALIDA_MODIFICADA');
    expect(acciones).toContain('AVISO_NOTIFICADO');
  });

  it('HU23-E3: avisa al tercero con correo, pide al titular que informe al que no, y omite al cancelado', async () => {
    const { grupo, titular, acudiente } = await crearGrupo();
    const [jueves] = proximas([4]);
    const [{ uuid: estudianteUuid }] = await db.query(`SELECT uuid FROM estudiante WHERE grupo_id = ?`, [grupo.id]);
    const comoAcudiente = { Authorization: `Bearer ${acudiente.accessToken}` };
    const autorizar = async (nombres: string, correo?: string): Promise<string> => {
      const { body } = await api()
        .post('/api/v1/autorizaciones')
        .set(comoAcudiente)
        .send({
          estudianteUuid,
          fecha: jueves,
          nombres,
          apellidos: 'Tercero',
          numeroDocumento: documento(),
          parentesco: 'TIO',
          correo,
        })
        .expect(201);
      return body.autorizacion.uuid;
    };
    const conCorreo = `${documento()}@tercero.co`;
    const cancelado = `${documento()}@tercero.co`;
    await autorizar('Luz', conCorreo);
    await autorizar('Tomás');
    await api()
      .delete(`/api/v1/autorizaciones/${await autorizar('Nadie', cancelado)}`)
      .set(comoAcudiente)
      .expect(200);
    correos.clear();

    await cambiar(
      grupo.id,
      { fechas: [jueves], hora: '10:00', motivo: 'REUNION_DOCENTES' },
      titular.accessToken,
    ).expect(201);

    correos.assertSent({ to: conCorreo });
    correos.assertSent({ to: acudiente.correo, subject: 'Avísale a Tomás Tercero del cambio de hora' });
    expect(correos.find({ to: cancelado })).toBeUndefined();
  });

  it('un segundo cambio para el mismo día reemplaza al primero', async () => {
    const { grupo } = await crearGrupo();
    const [lunes] = proximas([1]);
    await cambiar(grupo.id, { fechas: [lunes], hora: '10:00', motivo: 'FESTIVIDAD' }).expect(201);

    const { body } = await cambiar(grupo.id, {
      fechas: [lunes],
      hora: '09:30',
      motivo: 'OTRO',
      detalle: 'Simulacro de evacuación',
    }).expect(201);

    expect(body.dias).toEqual([{ fecha: lunes, horaAnterior: '10:00', hora: '09:30' }]);
    const [{ vigentes }] = await db.query(
      `SELECT COUNT(*) AS vigentes FROM cambio_hora_salida
        WHERE grupo_id = ? AND fecha = ? AND estado = 'VIGENTE'`,
      [grupo.id, lunes],
    );
    expect(Number(vigentes)).toBe(1);
  });

  it('HU23-E2: rechaza un día pasado, la misma hora, sin días o sin motivo', async () => {
    const { grupo } = await crearGrupo();
    const [martes] = proximas([2]);

    const pasado = await cambiar(grupo.id, {
      fechas: [sumarDias(hoyLocal(), -1)],
      hora: '10:00',
      motivo: 'FESTIVIDAD',
    }).expect(400);
    expect(pasado.body).toMatchObject({ campo: 'fechas', message: expect.stringContaining('Ese día ya pasó') });

    const igual = await cambiar(grupo.id, { fechas: [martes], hora: '12:00', motivo: 'FESTIVIDAD' }).expect(400);
    expect(igual.body).toMatchObject({
      campo: 'hora',
      message: expect.stringContaining('Esa ya es la hora de salida del grupo ese día'),
    });

    const sinDias = await cambiar(grupo.id, { fechas: [], hora: '10:00', motivo: 'FESTIVIDAD' }).expect(400);
    expect(JSON.stringify(sinDias.body.message)).toContain('Elige al menos un día');

    const sinMotivo = await cambiar(grupo.id, { fechas: [martes], hora: '10:00' }).expect(400);
    expect(JSON.stringify(sinMotivo.body.message)).toContain('Indica el motivo del cambio');
  });

  it('HU23-E4: otra docente no puede, y un acudiente tampoco', async () => {
    const { grupo } = await crearGrupo();
    const [miercoles] = proximas([3]);
    const otra = await crearUsuario('DOCENTE');
    const acudiente = await crearUsuario('ACUDIENTE');
    const cuerpo = { fechas: [miercoles], hora: '10:00', motivo: 'REUNION_DOCENTES' };

    await cambiar(grupo.id, cuerpo, otra.accessToken).expect(403);
    await cambiar(grupo.id, cuerpo, acudiente.accessToken).expect(403);
    const [{ total }] = await db.query('SELECT COUNT(*) AS total FROM cambio_hora_salida WHERE grupo_id = ?', [
      grupo.id,
    ]);
    expect(Number(total)).toBe(0);
  });
});
