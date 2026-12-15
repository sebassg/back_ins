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
import { Reloj } from '../src/common/reloj.js';
import { RestriccionesPort } from '../src/modules/restricciones/restricciones.port.js';

/**
 * HU04 (pase), HU05 (tercero) y HU06 (entrega) de punta a punta, contra
 * MariaDB. El reloj es fijo: un lunes lejano, con salida a las 12:00, para que
 * el resultado no dependa de cuándo corre la prueba.
 */
const LUNES = '2030-03-04';
const DOMINGO = '2030-03-10';
const MARTES = '2030-03-05';
/** Un instante en la hora de Colombia. */
const a = (hora: string, fecha = LUNES) =>
  new Date(`${fecha}T${hora}:00-05:00`);

describe('Pase, autorización y entrega (e2e)', () => {
  let app: INestApplication;
  let db: DataSource;
  /** Uno para todas las cuentas: calcularlo es costoso a propósito. */
  let hash: string;
  let correos: InMemoryMailTransport;
  const reloj = { ahora: () => a('11:50') };
  const restringidos = new Set<string>();
  const api = () => request(app.getHttpServer());

  const CLAVE = 'clave-segura-123';
  const documento = () => String(Math.floor(1e9 + Math.random() * 9e9));
  const alas = (hora: string, fecha?: string) => {
    reloj.ahora = () => a(hora, fecha);
  };

  async function crearUsuario(rol: 'ACUDIENTE' | 'DOCENTE') {
    const uuid = randomUUID();
    const numeroDocumento = documento();
    const correo = `${numeroDocumento}@prueba.edu.co`;
    await db.query(
      `INSERT INTO usuario (uuid, numero_documento, nombres, apellidos, correo, rol, estado)
       VALUES (?, ?, 'Marta', 'Gómez', ?, ?, 'ACTIVO')`,
      [uuid, numeroDocumento, correo, rol],
    );
    await db.query(
      `INSERT INTO credencial (usuario_id, hash_contrasena) SELECT id, ? FROM usuario WHERE uuid = ?`,
      [hash, uuid],
    );
    const { body } = await api()
      .post('/api/v1/auth/iniciar-sesion')
      .send({ numeroDocumento, contrasena: CLAVE })
      .expect(200);
    return { uuid, numeroDocumento, correo, token: body.accessToken as string };
  }

  /** Un grupo de lunes a viernes a las 12:00 con titular, niña y acudiente. */
  async function escena() {
    const docente = await crearUsuario('DOCENTE');
    const acudiente = await crearUsuario('ACUDIENTE');
    const nombre = `Pase ${documento()}`;
    await db.query(
      `INSERT INTO grupo (nombre, hora_salida, docente_id) SELECT ?, '12:00', id FROM usuario WHERE uuid = ?`,
      [nombre, docente.uuid],
    );
    const [{ id }] = await db.query('SELECT id FROM grupo WHERE nombre = ?', [
      nombre,
    ]);
    for (const dia of [1, 2, 3, 4, 5]) {
      await db.query(
        `INSERT INTO grupo_horario (grupo_id, dia_semana, hora_salida, vigente_desde) VALUES (?, ?, '12:00', '2026-01-01')`,
        [id, dia],
      );
    }
    const grupoId = String(id);
    const estudiante = await agregarEstudiante(grupoId, acudiente.uuid);
    return { docente, acudiente, grupoId, estudiante };
  }

  async function agregarEstudiante(grupoId: string, acudienteUuid: string) {
    const uuid = randomUUID();
    await db.query(
      `INSERT INTO estudiante (uuid, numero_documento, nombres, apellidos, grupo_id) VALUES (?, ?, 'Sofía', 'Ramírez', ?)`,
      [uuid, documento(), grupoId],
    );
    await db.query(
      `INSERT INTO acudiente_estudiante (estudiante_id, usuario_id, parentesco, titular)
       SELECT e.id, u.id, 'MADRE', TRUE FROM estudiante e, usuario u WHERE e.uuid = ? AND u.uuid = ?`,
      [uuid, acudienteUuid],
    );
    return uuid;
  }

  const get = (ruta: string, token: string) =>
    api().get(`/api/v1${ruta}`).set('Authorization', `Bearer ${token}`);
  const post = (ruta: string, token: string, cuerpo: object) =>
    api()
      .post(`/api/v1${ruta}`)
      .set('Authorization', `Bearer ${token}`)
      .send(cuerpo);

  const miPase = async (token: string) =>
    (await get('/pases/mios', token).expect(200)).body[0];
  const validar = async (token: string, cuerpo: object) =>
    (await post('/entregas/validar', token, cuerpo).expect(200)).body;

  const tercero = (estudianteUuid: string, cambios: object = {}) => ({
    estudianteUuid,
    fecha: LUNES,
    nombres: 'Luz Dary',
    apellidos: 'Ruiz Ospina',
    numeroDocumento: documento(),
    parentesco: 'TIO',
    ...cambios,
  });

  beforeAll(async () => {
    const modulo = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(ThrottlerGuard)
      .useValue({ canActivate: () => true })
      .overrideProvider(Reloj)
      .useValue({ ahora: () => reloj.ahora() })
      .overrideProvider(RestriccionesPort)
      .useValue({
        bloqueados: async (doc: string, ids: string[]) =>
          new Set(restringidos.has(doc) ? ids : []),
        conRestriccion: async () => new Set(),
      })
      .compile();
    app = modulo.createNestApplication();
    app.setGlobalPrefix('api/v1');
    await app.init();
    db = app.get<DataSource>(getDataSourceToken());
    hash = await app.get(PasswordHasher).hash(CLAVE);
    correos = app.get(MailTransport) as InMemoryMailTransport;
  });

  beforeEach(() => {
    alas('11:50');
    restringidos.clear();
  });

  afterAll(async () => {
    await app?.close();
  });

  describe('HU04 · pase del titular', () => {
    it('HU04-E1: ya existe al abrir, es siempre el mismo y no lleva datos del menor', async () => {
      const { acudiente, estudiante } = await escena();
      const [uno, dos] = await Promise.all([
        miPase(acudiente.token),
        miPase(acudiente.token),
      ]);

      expect(uno).toMatchObject({
        estado: 'VIGENTE',
        jornada: LUNES,
        vigencia: { horaSalida: '12:00', validoHasta: '13:00' },
        estudiante: { uuid: estudiante, nombres: 'Sofía' },
      });
      expect(dos.codigo).toBe(uno.codigo);
      expect(uno.codigo).not.toContain(estudiante);
      const [{ total }] = await db.query(
        'SELECT COUNT(*) AS total FROM pase_qr p JOIN estudiante e ON e.id = p.estudiante_id WHERE e.uuid = ?',
        [estudiante],
      );
      expect(Number(total)).toBe(1);
    });

    it('HU04-E2: sirve hasta una hora después de la salida y mañana hay otro', async () => {
      const { acudiente, docente } = await escena();
      const { codigo } = await miPase(acudiente.token);

      alas('13:00');
      expect((await miPase(acudiente.token)).estado).toBe('VIGENTE');
      alas('13:01');
      expect(await miPase(acudiente.token)).toMatchObject({
        estado: 'VENCIDO',
        codigo: null,
      });
      expect((await validar(docente.token, { codigo }))[0].resultado).toBe(
        'VENCIDO',
      );

      alas('11:50', MARTES);
      const nuevo = await miPase(acudiente.token);
      expect(nuevo.estado).toBe('VIGENTE');
      expect(nuevo.codigo).not.toBe(codigo);
      expect((await validar(docente.token, { codigo }))[0].resultado).toBe(
        'VENCIDO',
      );

      alas('11:50', DOMINGO);
      expect((await miPase(acudiente.token)).estado).toBe('SIN_CLASE');
    });

    it('HU23-E3: un cambio de hora ajusta el pase ya emitido', async () => {
      const { acudiente, docente, grupoId } = await escena();
      const { codigo } = await miPase(acudiente.token);
      await db.query(
        `INSERT INTO cambio_hora_salida (cambio_uuid, grupo_id, fecha, hora_anterior, hora_nueva, motivo, creado_por)
         SELECT ?, ?, ?, '12:00', '10:00', 'FESTIVIDAD', id FROM usuario WHERE uuid = ?`,
        [randomUUID(), grupoId, LUNES, docente.uuid],
      );

      expect(await miPase(acudiente.token)).toMatchObject({
        estado: 'VENCIDO',
        vigencia: { horaSalida: '10:00', validoHasta: '11:00' },
      });
      expect((await validar(docente.token, { codigo }))[0].resultado).toBe(
        'VENCIDO',
      );
    });

    it('HU04-E4: con una restricción no hay pase, y el que había queda revocado', async () => {
      const { acudiente, docente } = await escena();
      const { codigo } = await miPase(acudiente.token);
      restringidos.add(acudiente.numeroDocumento);

      expect(await miPase(acudiente.token)).toMatchObject({
        estado: 'BLOQUEADO',
        codigo: null,
      });
      const [veredicto] = await validar(docente.token, { codigo });
      expect(veredicto.resultado).toBe('RESTRICCION');
      await post('/entregas', docente.token, { codigo }).expect(409);

      // Si la medida se levanta, el revocado no revive: se emite otro.
      restringidos.clear();
      const nuevo = await miPase(acudiente.token);
      expect(nuevo.estado).toBe('VIGENTE');
      expect(nuevo.codigo).not.toBe(codigo);
      expect((await validar(docente.token, { codigo }))[0].resultado).toBe(
        'NO_AUTORIZADO',
      );
    });

    it('solo un acudiente tiene pase', async () => {
      const { docente } = await escena();
      await get('/pases/mios', docente.token).expect(403);
    });
  });

  describe('HU05 · autorización a un tercero', () => {
    it('HU05-E1 y E3: registra, avisa a la docente y emite un pase solo para ese día', async () => {
      const { acudiente, docente, estudiante } = await escena();
      correos.clear();
      const { body } = await post(
        '/autorizaciones',
        acudiente.token,
        tercero(estudiante, { fecha: MARTES }),
      ).expect(201);

      expect(body).toMatchObject({
        autorizacion: { estado: 'VIGENTE', fecha: MARTES },
        docente: { avisada: true },
      });
      correos.assertSent({ to: docente.correo });

      const { body: pase } = await get(
        `/autorizaciones/${body.autorizacion.uuid}/pase`,
        acudiente.token,
      ).expect(200);
      const { codigo } = pase;
      expect((await validar(docente.token, { codigo }))[0].resultado).toBe(
        'VENCIDO',
      );
      alas('11:50', MARTES);
      expect((await validar(docente.token, { codigo }))[0]).toMatchObject({
        resultado: 'AUTORIZADO',
        tipo: 'TERCERO',
        autorizo: 'Marta Gómez',
      });
    });

    it('HU05-E2: la ventana marca los días que se pueden elegir', async () => {
      const { acudiente, estudiante } = await escena();
      const { body } = await get(
        `/autorizaciones/ventana?estudianteUuid=${estudiante}`,
        acudiente.token,
      ).expect(200);

      expect(body.fechas).toHaveLength(8);
      expect(body.fechas[0]).toMatchObject({
        fecha: LUNES,
        disponible: false,
        motivo: 'FUERA_DE_PLAZO',
      });
      expect(body.fechas[1]).toMatchObject({
        fecha: MARTES,
        disponible: true,
        horaSalida: '12:00',
      });
      expect(body.fechas[6]).toMatchObject({
        fecha: DOMINGO,
        disponible: false,
        motivo: 'SIN_CLASE',
      });
    });

    it('HU05-E4: rechaza con el motivo concreto', async () => {
      const { acudiente, estudiante } = await escena();
      const intentar = async (cambios: object) =>
        (
          await post(
            '/autorizaciones',
            acudiente.token,
            tercero(estudiante, cambios),
          ).expect(400)
        ).body;

      expect(await intentar({})).toMatchObject({
        codigo: 'FUERA_DE_PLAZO',
        campo: 'fecha',
      });
      expect(await intentar({ fecha: '2030-03-01' })).toMatchObject({
        codigo: 'FUERA_DE_VENTANA',
        message: expect.stringContaining('ya pasó'),
      });
      expect(await intentar({ fecha: '2030-03-12' })).toMatchObject({
        codigo: 'FUERA_DE_VENTANA',
      });
      expect(await intentar({ fecha: DOMINGO })).toMatchObject({
        codigo: 'SIN_CLASE',
      });
      restringidos.add('71604332');
      expect(
        await intentar({ fecha: MARTES, numeroDocumento: '71604332' }),
      ).toMatchObject({
        codigo: 'RESTRICCION',
        campo: 'numeroDocumento',
      });
      // A las 10:00 en punto faltan 2 horas: todavía está a tiempo.
      alas('10:00');
      await post(
        '/autorizaciones',
        acudiente.token,
        tercero(estudiante),
      ).expect(201);
    });

    it('no autoriza dos veces a la misma persona el mismo día, ni sobre hijos ajenos', async () => {
      const uno = await escena();
      const otro = await escena();
      const cuerpo = tercero(uno.estudiante, { fecha: MARTES });
      const { body } = await post(
        '/autorizaciones',
        uno.acudiente.token,
        cuerpo,
      ).expect(201);
      const repetida = await post(
        '/autorizaciones',
        uno.acudiente.token,
        cuerpo,
      ).expect(409);
      expect(repetida.body.campo).toBe('numeroDocumento');

      await post('/autorizaciones', otro.acudiente.token, cuerpo).expect(404);
      await get(
        `/autorizaciones/${body.autorizacion.uuid}/pase`,
        otro.acudiente.token,
      ).expect(404);
      await api()
        .delete(`/api/v1/autorizaciones/${body.autorizacion.uuid}`)
        .set('Authorization', `Bearer ${otro.acudiente.token}`)
        .expect(404);
      await post('/autorizaciones', uno.docente.token, cuerpo).expect(403);
    });

    it('HU05-E5: lista, cancela, revoca el pase y avisa; una usada no se cancela', async () => {
      const { acudiente, docente, estudiante } = await escena();
      alas('09:00');
      const { body } = await post(
        '/autorizaciones',
        acudiente.token,
        tercero(estudiante),
      ).expect(201);
      const { uuid } = body.autorizacion;
      const { codigo } = (
        await get(`/autorizaciones/${uuid}/pase`, acudiente.token)
      ).body;
      const cancelar = (id: string) =>
        api()
          .delete(`/api/v1/autorizaciones/${id}`)
          .set('Authorization', `Bearer ${acudiente.token}`);
      correos.clear();

      const { body: cancelada } = await cancelar(uuid).expect(200);
      expect(cancelada.autorizacion.estado).toBe('CANCELADA');
      correos.assertSent({ to: docente.correo });
      expect((await validar(docente.token, { codigo }))[0].resultado).toBe(
        'NO_AUTORIZADO',
      );
      await cancelar(uuid).expect(409);

      const { body: otra } = await post(
        '/autorizaciones',
        acudiente.token,
        tercero(estudiante),
      ).expect(201);
      const pase = (
        await get(
          `/autorizaciones/${otra.autorizacion.uuid}/pase`,
          acudiente.token,
        )
      ).body;
      await post('/entregas', docente.token, {
        codigo: pase.codigo,
        documentoCotejado: true,
      }).expect(201);
      await cancelar(otra.autorizacion.uuid).expect(409);
      const { body: mias } = await get(
        '/autorizaciones/mias',
        acudiente.token,
      ).expect(200);
      expect(mias.map((m: { estado: string }) => m.estado)).toEqual([
        'USADA',
        'CANCELADA',
      ]);
    });
  });

  describe('HU06 · entrega en la portería', () => {
    it('HU06-E1, E2 y E4: valida, entrega una sola vez y actualiza la lista', async () => {
      const { acudiente, docente, grupoId, estudiante } = await escena();
      const { codigo } = await miPase(acudiente.token);
      const [veredicto] = await validar(docente.token, { codigo });
      expect(veredicto).toMatchObject({
        resultado: 'AUTORIZADO',
        tipo: 'TITULAR',
        manual: false,
      });
      // Validar no registra nada.
      expect(
        (await get(`/entregas/grupo/${grupoId}`, docente.token)).body,
      ).toMatchObject({
        entregados: 0,
        total: 1,
      });

      alas('12:04');
      const respuestas = await Promise.all([
        post('/entregas', docente.token, { codigo }),
        post('/entregas', docente.token, { codigo }),
      ]);
      expect(new Set(respuestas.map((r) => r.status))).toEqual(
        new Set([201, 409]),
      );

      const [usado] = await validar(docente.token, { codigo });
      expect(usado).toMatchObject({
        resultado: 'PASE_USADO',
        motivo: 'Este pase ya se usó hoy a las 12:04',
      });
      const { body: salida } = await get(
        `/entregas/grupo/${grupoId}`,
        docente.token,
      ).expect(200);
      expect(salida).toMatchObject({
        entregados: 1,
        estudiantes: [
          {
            uuid: estudiante,
            estado: 'ENTREGADO',
            entrega: { adulto: 'Marta Gómez' },
          },
        ],
      });
      // HU04-E3: el acudiente lo conserva como comprobante.
      expect(await miPase(acudiente.token)).toMatchObject({
        estado: 'USADO',
        entrega: { momento: a('12:04').toISOString() },
      });
    });

    it('HU06-E3: el tercero exige cotejar el documento, y el titular ya no puede retirar', async () => {
      const { acudiente, docente, grupoId, estudiante } = await escena();
      alas('09:00');
      const { body } = await post(
        '/autorizaciones',
        acudiente.token,
        tercero(estudiante),
      ).expect(201);
      const { codigo } = (
        await get(
          `/autorizaciones/${body.autorizacion.uuid}/pase`,
          acudiente.token,
        )
      ).body;
      const delTitular = (await miPase(acudiente.token)).codigo;
      expect(
        (await get(`/entregas/grupo/${grupoId}`, docente.token)).body
          .estudiantes[0].terceros,
      ).toEqual(['Luz Dary Ruiz Ospina']);

      const sinCotejo = await post('/entregas', docente.token, {
        codigo,
      }).expect(400);
      expect(sinCotejo.body.campo).toBe('documentoCotejado');
      await post('/entregas', docente.token, {
        codigo,
        documentoCotejado: true,
      }).expect(201);

      const [otro] = await validar(docente.token, { codigo: delTitular });
      expect(otro).toMatchObject({
        resultado: 'PASE_USADO',
        motivo:
          'El estudiante ya salió hoy a las 09:00 con Luz Dary Ruiz Ospina',
      });
    });

    it('HU06-E5: un código ajeno o un documento sin vínculo no autoriza', async () => {
      const { docente } = await escena();
      for (const cuerpo of [
        { codigo: 'https://ejemplo.com' },
        { documento: documento() },
      ]) {
        const [v] = await validar(docente.token, cuerpo);
        expect(v).toMatchObject({
          resultado: 'NO_AUTORIZADO',
          estudiante: null,
        });
      }
      await post('/entregas/validar', docente.token, {}).expect(400);
    });

    it('HU06-E5: un titular al que le quitaron el vínculo ya no puede retirar', async () => {
      const { acudiente, docente, estudiante } = await escena();
      const { codigo } = await miPase(acudiente.token);
      await db.query(
        `UPDATE acudiente_estudiante ae JOIN estudiante e ON e.id = ae.estudiante_id
            SET ae.estado = 'INACTIVO' WHERE e.uuid = ?`,
        [estudiante],
      );
      expect((await validar(docente.token, { codigo }))[0].resultado).toBe(
        'NO_AUTORIZADO',
      );
      await post('/entregas', docente.token, { codigo }).expect(409);
    });

    it('HU06-E7: digitar el documento da el mismo veredicto, por estudiante, y queda como manual', async () => {
      const { acudiente, docente, grupoId } = await escena();
      const hermano = await agregarEstudiante(grupoId, acudiente.uuid);
      const cuerpo = { documento: acudiente.numeroDocumento };

      const veredictos = await validar(docente.token, cuerpo);
      expect(veredictos).toHaveLength(2);
      expect(veredictos[0]).toMatchObject({
        resultado: 'AUTORIZADO',
        manual: true,
      });
      await post('/entregas', docente.token, cuerpo).expect(400);
      const { body } = await post('/entregas', docente.token, {
        ...cuerpo,
        estudianteUuid: hermano,
      }).expect(201);
      expect(body).toMatchObject({
        manual: true,
        estudiante: { uuid: hermano },
      });
      const [{ manual }] = await db.query(
        'SELECT validacion_manual AS manual FROM entrega WHERE uuid = ?',
        [body.uuid],
      );
      expect(Number(manual)).toBe(1);
      expect(
        (await get(`/entregas/grupo/${grupoId}`, docente.token)).body,
      ).toMatchObject({
        entregados: 1,
        total: 2,
      });
    });

    it('RNF-04: la bitácora de entregas no admite cambios ni borrados', async () => {
      const { acudiente, docente } = await escena();
      const { codigo } = await miPase(acudiente.token);
      const { body } = await post('/entregas', docente.token, {
        codigo,
      }).expect(201);
      await expect(
        db.query('UPDATE entrega SET momento = NOW() WHERE uuid = ?', [
          body.uuid,
        ]),
      ).rejects.toThrow(/RNF-04/);
      await expect(
        db.query('DELETE FROM entrega WHERE uuid = ?', [body.uuid]),
      ).rejects.toThrow(/RNF-04/);
    });

    it('la lista es de la titular y la portería, de las docentes', async () => {
      const uno = await escena();
      const otra = await crearUsuario('DOCENTE');
      await get(`/entregas/grupo/${uno.grupoId}`, otra.token).expect(403);
      await post('/entregas/validar', uno.acudiente.token, {
        documento: '123456',
      }).expect(403);
    });

    it('RNF-01: el veredicto responde muy por debajo de los 3 segundos', async () => {
      const { acudiente, docente } = await escena();
      const { codigo } = await miPase(acudiente.token);
      const inicio = performance.now();
      await validar(docente.token, { codigo });
      expect(performance.now() - inicio).toBeLessThan(1000);
    });
  });
});
