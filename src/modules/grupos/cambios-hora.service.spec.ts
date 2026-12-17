import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import type { UsuarioAutenticado } from '../usuarios/usuario.types.js';
import { CambiosHoraService, fechaLegible } from './cambios-hora.service.js';
import type { RegistrarCambioHoraDto } from './dto/cambio-hora.dto.js';
import { registrarCambioHoraSchema } from './dto/cambio-hora.dto.js';
import type { TerceroAfectado } from './cambios-hora.repository.js';
import type { FilaGrupo } from './grupos.repository.js';
import type { HoraEfectiva } from './hora-salida.service.js';

const ADMIN: UsuarioAutenticado = { uuid: '11111111-1111-4111-8111-111111111111', rol: 'ADMINISTRATIVO' };
const TITULAR: UsuarioAutenticado = { uuid: '22222222-2222-4222-8222-222222222222', rol: 'DOCENTE' };
const OTRA: UsuarioAutenticado = { uuid: '33333333-3333-4333-8333-333333333333', rol: 'DOCENTE' };
const HOY = '2026-12-14'; // lunes

const GRUPO: FilaGrupo = {
  id: '1',
  nombre: 'Transición A',
  jornada: 'MANANA',
  horaSalida: '12:00',
  docenteId: '2',
  docente: { uuid: TITULAR.uuid, nombres: 'Ana María', apellidos: 'Restrepo' },
  estudiantes: 23,
};

/** L–J 12:00 · V 11:00, sin clase el fin de semana. */
function habitual(fecha: string): string | null {
  const dia = new Date(`${fecha}T12:00:00Z`).getUTCDay();
  return dia === 5 ? '11:00' : dia === 0 || dia === 6 ? null : '12:00';
}

const LUZ: TerceroAfectado = {
  fecha: '2026-12-17',
  tercero: 'Luz Dary Ruiz',
  correo: 'luz@x.co',
  estudiante: 'Sofía Ramírez',
  correoTitular: 'a@x.co',
};

function crear({
  grupo = GRUPO as FilaGrupo | null,
  correos = ['a@x.co', 'b@x.co'],
  terceros = [] as TerceroAfectado[],
  falla = false,
} = {}) {
  const cuentas: Record<string, { id: string }> = {
    [ADMIN.uuid]: { id: '9' },
    [TITULAR.uuid]: { id: '2' },
    [OTRA.uuid]: { id: '3' },
  };
  const grupos = { buscar: vi.fn().mockResolvedValue(grupo) };
  const cambios = {
    registrar: vi.fn().mockResolvedValue('c-1'),
    correosDestinatarios: vi.fn().mockResolvedValue(correos),
    tercerosAfectados: vi.fn().mockResolvedValue(terceros),
  };
  const horas = {
    efectivas: vi.fn().mockImplementation(async (_: string, fechas: string[]): Promise<HoraEfectiva[]> =>
      fechas.map((fecha) => ({ fecha, hora: habitual(fecha), habitual: habitual(fecha), cambio: false })),
    ),
  };
  const usuarios = { buscarEstado: vi.fn().mockImplementation(async (uuid: string) => cuentas[uuid] ?? null) };
  const auditoria = { registrar: vi.fn().mockResolvedValue(undefined) };
  const mailer = {
    send: vi.fn().mockImplementation(async ({ to }: { to: string }) => {
      if (falla && to === 'b@x.co') throw new Error('SMTP caído');
    }),
  };
  const servicio = new CambiosHoraService(
    grupos as never,
    cambios as never,
    horas as never,
    usuarios as never,
    auditoria as never,
    mailer as never,
  );
  vi.spyOn(servicio, 'hoy').mockReturnValue(HOY);
  return { servicio, cambios, auditoria, mailer };
}

const dto = (cambios: Partial<RegistrarCambioHoraDto> = {}): RegistrarCambioHoraDto => ({
  fechas: ['2026-12-17', '2026-12-18'],
  hora: '10:00',
  motivo: 'FESTIVIDAD',
  ...cambios,
});

describe('cambio puntual de la hora de salida (HU23)', () => {
  it('HU23-E1: registra los días con su hora anterior, deja la bitácora y avisa', async () => {
    const { servicio, cambios, auditoria, mailer } = crear();

    const resultado = await servicio.registrar('1', dto({ fechas: ['2026-12-18', '2026-12-17'] }), TITULAR, '::1');

    expect(cambios.registrar).toHaveBeenCalledWith({
      grupoId: '1',
      dias: [
        { fecha: '2026-12-17', horaAnterior: '12:00', hora: '10:00' },
        { fecha: '2026-12-18', horaAnterior: '11:00', hora: '10:00' },
      ],
      hora: '10:00',
      motivo: 'FESTIVIDAD',
      detalle: null,
      actorId: '2',
    });
    expect(resultado).toEqual({
      cambio: 'c-1',
      dias: [
        { fecha: '2026-12-17', horaAnterior: '12:00', hora: '10:00' },
        { fecha: '2026-12-18', horaAnterior: '11:00', hora: '10:00' },
      ],
      avisados: 2,
    });
    expect(mailer.send).toHaveBeenCalledTimes(2);
    expect(mailer.send.mock.calls[0][0].subject).toBe('Cambio en la hora de salida de Transición A');
    expect(auditoria.registrar).toHaveBeenCalledWith(
      expect.objectContaining({
        accion: 'HORA_SALIDA_MODIFICADA',
        detalle: expect.objectContaining({
          dias: [
            { fecha: '2026-12-17', anterior: '12:00', nueva: '10:00' },
            { fecha: '2026-12-18', anterior: '11:00', nueva: '10:00' },
          ],
        }),
      }),
    );
    expect(auditoria.registrar).toHaveBeenCalledWith(
      expect.objectContaining({ accion: 'AVISO_NOTIFICADO', detalle: { cambio: 'c-1', canal: 'correo', destinatarios: 2 } }),
    );
  });

  it('se puede registrar para hoy mismo (RN-S50)', async () => {
    const { servicio, cambios } = crear();
    await servicio.registrar('1', dto({ fechas: [HOY] }), ADMIN);
    expect(cambios.registrar).toHaveBeenCalled();
  });

  it('un correo que no sale no deshace el cambio: cuenta solo los que salieron', async () => {
    const { servicio } = crear({ falla: true });
    const { avisados } = await servicio.registrar('1', dto(), ADMIN);
    expect(avisados).toBe(1);
  });

  it('HU23-E3: le escribe al tercero autorizado con el día, la hora nueva y el estudiante', async () => {
    const { servicio, cambios, mailer } = crear({ terceros: [LUZ] });

    const { avisados } = await servicio.registrar('1', dto({ motivo: 'OTRO', detalle: 'Detalle interno' }), TITULAR);

    expect(cambios.tercerosAfectados).toHaveBeenCalledWith('1', ['2026-12-17', '2026-12-18']);
    expect(avisados).toBe(3);
    const alTercero = mailer.send.mock.calls.map(([m]) => m).filter((m) => m.to === 'luz@x.co');
    expect(alTercero).toHaveLength(1);
    const texto = String(alTercero[0].html);
    expect(texto).toContain('jue 17 dic, Sofía Ramírez sale a las 10:00');
    expect(texto).not.toContain('Detalle interno');
    expect(texto).not.toContain(GRUPO.nombre);
  });

  it('HU23-E3: si el tercero no dejó correo, le pide al titular que le informe', async () => {
    const { servicio, mailer } = crear({ terceros: [{ ...LUZ, correo: null }] });

    const { avisados } = await servicio.registrar('1', dto(), TITULAR);

    expect(avisados).toBe(2);
    expect(mailer.send).toHaveBeenLastCalledWith(
      expect.objectContaining({ to: 'a@x.co', subject: 'Avísale a Luz Dary Ruiz del cambio de hora' }),
    );
  });

  it('HU23-E3: si el correo del tercero no sale, el cambio queda y se le pide al titular', async () => {
    const { servicio, mailer } = crear({ correos: ['a@x.co'], terceros: [{ ...LUZ, correo: 'b@x.co' }], falla: true });

    const { cambio, avisados } = await servicio.registrar('1', dto(), TITULAR);

    expect(cambio).toBe('c-1');
    expect(avisados).toBe(1);
    expect(mailer.send).toHaveBeenLastCalledWith(
      expect.objectContaining({ to: 'a@x.co', subject: 'Avísale a Luz Dary Ruiz del cambio de hora' }),
    );
  });

  it('HU23-E2: rechaza un día que ya pasó, nombrándolo', async () => {
    const { servicio, cambios } = crear();
    const intento = servicio.registrar('1', dto({ fechas: ['2026-12-11', '2026-12-17'] }), ADMIN);
    await expect(intento).rejects.toBeInstanceOf(BadRequestException);
    await expect(intento).rejects.toMatchObject({
      response: { message: `Ese día ya pasó: ${fechaLegible('2026-12-11')}`, campo: 'fechas' },
    });
    expect(cambios.registrar).not.toHaveBeenCalled();
  });

  it('HU23-E2: rechaza la misma hora que ese día ya tiene', async () => {
    const { servicio } = crear();
    await expect(servicio.registrar('1', dto({ hora: '11:00' }), ADMIN)).rejects.toMatchObject({
      response: { message: `Esa ya es la hora de salida del grupo ese día: ${fechaLegible('2026-12-18')}`, campo: 'hora' },
    });
  });

  it('rechaza un día en que el grupo no tiene clase', async () => {
    const { servicio } = crear();
    await expect(servicio.registrar('1', dto({ fechas: ['2026-12-19'] }), ADMIN)).rejects.toMatchObject({
      response: { campo: 'fechas', message: expect.stringContaining('Ese día el grupo no tiene clase') },
    });
  });

  it('HU23-E2: sin días, sin motivo o «otro» sin detalle no pasan la validación', () => {
    const errores = (cuerpo: unknown) =>
      registrarCambioHoraSchema.safeParse(cuerpo).error?.issues.map((i) => i.message) ?? [];
    expect(errores({ fechas: [], hora: '10:00', motivo: 'FESTIVIDAD' })).toContain('Elige al menos un día');
    expect(errores({ fechas: ['2026-12-17'], hora: '10:00' })).toContain('Indica el motivo del cambio');
    expect(errores({ fechas: ['2026-12-17'], hora: '10:00', motivo: 'OTRO', detalle: 'corto' })).toContain(
      'Describe el motivo (mínimo 10 caracteres)',
    );
    expect(errores({ fechas: ['2026-02-30'], hora: '10:00', motivo: 'FESTIVIDAD' })).toContain('Fecha inválida');
  });

  it('HU23-E4: una docente que no es la titular no puede cambiar la hora', async () => {
    const { servicio, cambios } = crear();
    await expect(servicio.registrar('1', dto(), OTRA)).rejects.toBeInstanceOf(ForbiddenException);
    expect(cambios.registrar).not.toHaveBeenCalled();
  });

  it('un grupo que no existe', async () => {
    const { servicio } = crear({ grupo: null });
    await expect(servicio.registrar('99', dto(), ADMIN)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('lee las fechas como en el aviso', () => {
    expect(fechaLegible('2026-12-18')).toBe('vie 18 dic');
  });
});
