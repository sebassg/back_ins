import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import type { UsuarioAutenticado } from '../usuarios/usuario.types.js';
import type { CrearGrupoDto } from './dto/grupo.dto.js';
import type { FilaGrupo } from './grupos.repository.js';
import { GruposService, MENSAJE_TITULAR } from './grupos.service.js';

const ADMIN: UsuarioAutenticado = {
  uuid: '11111111-1111-4111-8111-111111111111',
  rol: 'ADMINISTRATIVO',
};
const DOCENTE: UsuarioAutenticado = {
  uuid: '22222222-2222-4222-8222-222222222222',
  rol: 'DOCENTE',
};
const UUID_DOCENTE = '33333333-3333-4333-8333-333333333333';
const LV = [1, 2, 3, 4, 5].map((dia) => ({ dia, hora: '12:00' }));
const HOY = '2026-12-14';

const fila = (cambios: Partial<FilaGrupo> = {}): FilaGrupo => ({
  id: '9',
  nombre: 'Transición C',
  jornada: 'MANANA',
  horaSalida: '12:00',
  docenteId: null,
  docente: null,
  estudiantes: 0,
  ...cambios,
});

function crear({
  grupo = fila() as FilaGrupo | null,
  nombreEnUso = false,
  cuentas = {} as Record<string, { id: string; rol: string; estado: string }>,
  horarioActual = LV,
} = {}) {
  const todas: Record<string, { id: string; rol: string; estado: string }> = {
    [ADMIN.uuid]: { id: '1', rol: 'ADMINISTRATIVO', estado: 'ACTIVO' },
    [DOCENTE.uuid]: { id: '2', rol: 'DOCENTE', estado: 'ACTIVO' },
    ...cuentas,
  };
  const grupos = {
    listar: vi.fn().mockResolvedValue(grupo ? [grupo] : []),
    buscar: vi.fn().mockResolvedValue(grupo),
    horariosEn: vi
      .fn()
      .mockImplementation(
        async (ids: string[]) => new Map(ids.map((id) => [id, horarioActual])),
      ),
    horarioProgramado: vi.fn().mockResolvedValue(null),
    estudiantesActivos: vi.fn().mockResolvedValue([]),
    historial: vi.fn().mockResolvedValue([]),
    nombreEnUso: vi.fn().mockResolvedValue(nombreEnUso),
    crear: vi.fn().mockResolvedValue('9'),
    renombrar: vi.fn().mockResolvedValue(undefined),
    cambiarHorario: vi.fn().mockResolvedValue('2026-12-15'),
    asignarDocente: vi.fn().mockResolvedValue(undefined),
  };
  const usuarios = {
    buscarEstado: vi
      .fn()
      .mockImplementation(async (uuid: string) => todas[uuid] ?? null),
  };
  const auditoria = { registrar: vi.fn().mockResolvedValue(undefined) };
  const cambios = { proximos: vi.fn().mockResolvedValue([]) };
  const servicio = new GruposService(
    grupos as never,
    usuarios as never,
    auditoria as never,
    cambios as never,
  );
  vi.spyOn(servicio, 'hoy').mockReturnValue(HOY);
  return { servicio, grupos, auditoria };
}

const nuevo = (cambios: Partial<CrearGrupoDto> = {}): CrearGrupoDto => ({
  nombre: 'Transición C',
  horario: LV,
  ...cambios,
});

describe('GruposService · crear (HU36)', () => {
  it('HU36-E1: crea el grupo con su horario desde hoy y deja el autor en la bitácora', async () => {
    const { servicio, grupos, auditoria } = crear();

    const grupo = await servicio.crear(nuevo(), ADMIN, '10.0.0.1');

    expect(grupos.crear).toHaveBeenCalledWith(
      expect.objectContaining({
        nombre: 'Transición C',
        horaReferencia: '12:00',
        actorId: '1',
        hoy: HOY,
        docenteId: null,
      }),
    );
    expect(auditoria.registrar).toHaveBeenCalledWith(
      expect.objectContaining({
        accion: 'GRUPO_CREADO',
        entidad: 'grupo',
        entidadId: '9',
        usuarioId: '1',
      }),
    );
    expect(grupo.horarioResumido).toBe('L–V 12:00');
  });

  it('HU36-E1 con HU32-E1: si se eligió la titular, la asigna y lo registra', async () => {
    const { servicio, grupos, auditoria } = crear({
      cuentas: {
        [UUID_DOCENTE]: { id: '5', rol: 'DOCENTE', estado: 'ACTIVO' },
      },
    });

    await servicio.crear(nuevo({ docenteUuid: UUID_DOCENTE }), ADMIN);

    expect(grupos.crear).toHaveBeenCalledWith(
      expect.objectContaining({ docenteId: '5' }),
    );
    expect(auditoria.registrar).toHaveBeenCalledWith(
      expect.objectContaining({
        accion: 'GRUPO_DOCENTE_ASIGNADA',
        detalle: { anterior: null, nueva: UUID_DOCENTE },
      }),
    );
  });

  it('HU36-E2: un nombre en uso responde 409 sobre el campo nombre', async () => {
    const { servicio, grupos } = crear({ nombreEnUso: true });

    const error = await servicio.crear(nuevo(), ADMIN).catch((e) => e);

    expect(error).toBeInstanceOf(ConflictException);
    expect(error.getResponse()).toMatchObject({
      campo: 'nombre',
      message: 'Ya hay un grupo con ese nombre',
    });
    expect(grupos.crear).not.toHaveBeenCalled();
  });

  it('HU36-E3: señala cada día marcado sin hora', async () => {
    const { servicio, grupos } = crear();

    const error = await servicio
      .crear(
        nuevo({
          horario: [
            { dia: 1, hora: '12:00' },
            { dia: 3, hora: '' },
            { dia: 5, hora: null },
          ],
        }),
        ADMIN,
      )
      .catch((e) => e);

    expect(error).toBeInstanceOf(BadRequestException);
    expect(error.getResponse()).toMatchObject({
      message: 'Indica la hora de salida del día',
      campo: 'horario',
      dias: [3, 5],
    });
    expect(grupos.crear).not.toHaveBeenCalled();
  });
});

describe('GruposService · consultar (HU37)', () => {
  it('HU37-E1: el administrativo ve todos los grupos', async () => {
    const { servicio, grupos } = crear();

    await servicio.listar(ADMIN);

    expect(grupos.listar).toHaveBeenCalledWith(undefined);
    expect(grupos.horariosEn).toHaveBeenCalledWith(['9'], HOY);
  });

  it('HU37-E4: la docente ve solo sus grupos', async () => {
    const { servicio, grupos } = crear();

    await servicio.listar(DOCENTE);

    expect(grupos.listar).toHaveBeenCalledWith('2');
  });

  it('HU37-E4: la docente no abre el grupo de otra', async () => {
    const { servicio } = crear({ grupo: fila({ docenteId: '8' }) });

    await expect(servicio.detalle('9', DOCENTE)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });

  it('HU37-E2: un grupo inexistente responde 404', async () => {
    const { servicio } = crear({ grupo: null });

    await expect(servicio.detalle('404', ADMIN)).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });
});

describe('GruposService · editar (HU38)', () => {
  it('HU38-E1: renombra y registra el valor anterior y el nuevo', async () => {
    const { servicio, grupos, auditoria } = crear();

    await servicio.renombrar('9', { nombre: 'Transición D' }, ADMIN);

    expect(grupos.renombrar).toHaveBeenCalledWith('9', 'Transición D');
    expect(auditoria.registrar).toHaveBeenCalledWith(
      expect.objectContaining({
        accion: 'GRUPO_ACTUALIZADO',
        detalle: {
          campo: 'nombre',
          anterior: 'Transición C',
          nuevo: 'Transición D',
        },
      }),
    );
  });

  it('HU38-E1: el nombre sigue siendo único', async () => {
    const { servicio, grupos } = crear({ nombreEnUso: true });

    await expect(
      servicio.renombrar('9', { nombre: 'Transición A' }, ADMIN),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(grupos.nombreEnUso).toHaveBeenCalledWith('Transición A', '9');
  });

  it('HU38-E2: el horario nuevo rige desde mañana y queda en la bitácora', async () => {
    const { servicio, grupos, auditoria } = crear();
    const nuevoHorario = [...LV.slice(0, 4), { dia: 5, hora: '11:00' }];

    await servicio.cambiarHorario('9', { horario: nuevoHorario }, ADMIN);

    expect(grupos.cambiarHorario).toHaveBeenCalledWith(
      '9',
      nuevoHorario,
      '12:00',
      HOY,
      '1',
    );
    expect(auditoria.registrar).toHaveBeenCalledWith(
      expect.objectContaining({
        accion: 'HORARIO_GRUPO_ACTUALIZADO',
        detalle: {
          anterior: 'L–V 12:00',
          nuevo: 'L–J 12:00 · V 11:00',
          vigenteDesde: '2026-12-15',
        },
      }),
    );
  });

  it('HU38-E2: rechaza un horario igual al que ya tiene', async () => {
    const { servicio, grupos } = crear();

    await expect(
      servicio.cambiarHorario('9', { horario: LV }, ADMIN),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(grupos.cambiarHorario).not.toHaveBeenCalled();
  });
});

describe('GruposService · docente titular (HU32)', () => {
  it('HU32-E1 y HU32-E3: asigna o releva, y el relevo nombra a la anterior', async () => {
    const anterior = {
      uuid: '55555555-5555-4555-8555-555555555555',
      nombres: 'Ana',
      apellidos: 'Restrepo',
    };
    const { servicio, grupos, auditoria } = crear({
      grupo: fila({ docenteId: '8', docente: anterior }),
      cuentas: {
        [UUID_DOCENTE]: { id: '5', rol: 'DOCENTE', estado: 'ACTIVO' },
      },
    });

    await servicio.asignarDocente('9', { docenteUuid: UUID_DOCENTE }, ADMIN);

    expect(grupos.asignarDocente).toHaveBeenCalledWith('9', '5');
    expect(auditoria.registrar).toHaveBeenCalledWith(
      expect.objectContaining({
        accion: 'GRUPO_DOCENTE_ASIGNADA',
        detalle: { anterior: anterior.uuid, nueva: UUID_DOCENTE },
      }),
    );
  });

  it.each([
    ['un administrativo', { id: '5', rol: 'ADMINISTRATIVO', estado: 'ACTIVO' }],
    [
      'una docente desactivada',
      { id: '5', rol: 'DOCENTE', estado: 'INACTIVO' },
    ],
    [
      'una docente sin activar',
      { id: '5', rol: 'DOCENTE', estado: 'PENDIENTE_ACTIVACION' },
    ],
  ])('HU32-E2: rechaza a %s como titular', async (_caso, cuenta) => {
    const { servicio, grupos } = crear({ cuentas: { [UUID_DOCENTE]: cuenta } });

    const error = await servicio
      .asignarDocente('9', { docenteUuid: UUID_DOCENTE }, ADMIN)
      .catch((e) => e);

    expect(error).toBeInstanceOf(BadRequestException);
    expect(error.getResponse()).toMatchObject({
      message: MENSAJE_TITULAR,
      campo: 'docenteUuid',
    });
    expect(grupos.asignarDocente).not.toHaveBeenCalled();
  });
});
