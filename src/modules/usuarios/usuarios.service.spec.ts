import { ConflictException, NotFoundException } from '@nestjs/common';
import {
  buscarCuentasSchema,
  crearCuentaSchema,
  type CrearCuentaDto,
} from './dto/usuario.dto.js';
import type { PerfilUsuario, UsuarioAutenticado } from './usuario.types.js';
import { ConflictoDeRegistro } from './usuarios.repository.js';
import { UsuariosService } from './usuarios.service.js';

const ADMIN: UsuarioAutenticado = {
  uuid: '11111111-1111-4111-8111-111111111111',
  rol: 'ADMINISTRATIVO',
};
const UUID_NUEVA = '44444444-4444-4444-8444-444444444444';

function dto(cambios: Partial<CrearCuentaDto> = {}): CrearCuentaDto {
  return {
    tipoDocumento: 'CC',
    numeroDocumento: '43512778',
    nombres: 'Liliana',
    apellidos: 'Gaviria Ochoa',
    correo: 'liliana.gaviria@iestebanochoa.edu.co',
    usuarioInstitucional: 'lgaviria',
    rol: 'DOCENTE',
    ...cambios,
  };
}

function crear({
  documentoEnUso = false,
  correoEnUso = false,
  usuarioEnUso = false,
  carrera = null as ConflictoDeRegistro | null,
} = {}) {
  const perfil = { uuid: UUID_NUEVA, rol: 'DOCENTE' } as PerfilUsuario;
  const usuarios = {
    buscarPorDocumento: vi
      .fn()
      .mockResolvedValue(documentoEnUso ? { uuid: 'otro' } : null),
    duenoDelCorreo: vi.fn().mockResolvedValue(correoEnUso ? 'otro' : null),
    usuarioInstitucionalEnUso: vi.fn().mockResolvedValue(usuarioEnUso),
    buscarEstado: vi
      .fn()
      .mockResolvedValue({ id: '1', rol: 'ADMINISTRATIVO', estado: 'ACTIVO' }),
    crearCuenta: carrera
      ? vi.fn().mockRejectedValue(carrera)
      : vi.fn().mockResolvedValue({ id: '7', uuid: UUID_NUEVA }),
    perfil: vi.fn().mockResolvedValue(perfil),
    fichaCuenta: vi.fn().mockResolvedValue(null),
  };
  const auditoria = { registrar: vi.fn().mockResolvedValue(undefined) };
  const activacion = { send: vi.fn().mockResolvedValue(undefined) };
  const servicio = new UsuariosService(
    usuarios as never,
    auditoria as never,
    activacion as never,
  );
  return { servicio, usuarios, auditoria, activacion, perfil };
}

describe('UsuariosService.crearCuenta (HU28)', () => {
  it('HU28-E1: crea la cuenta pendiente, audita y envía el enlace de activación', async () => {
    const { servicio, usuarios, auditoria, activacion, perfil } = crear();

    await expect(servicio.crearCuenta(dto(), ADMIN, '10.0.0.1')).resolves.toBe(
      perfil,
    );

    expect(usuarios.crearCuenta).toHaveBeenCalledWith(dto(), '1');
    expect(auditoria.registrar).toHaveBeenCalledWith(
      expect.objectContaining({
        accion: 'USUARIO_CREADO',
        usuarioId: '1',
        entidadId: UUID_NUEVA,
        detalle: { rol: 'DOCENTE' },
      }),
    );
    expect(activacion.send).toHaveBeenCalledWith({
      id: UUID_NUEVA,
      email: 'liliana.gaviria@iestebanochoa.edu.co',
    });
  });

  it('un fallo del correo no tumba la creación: el enlace se puede reenviar (HU33-E2)', async () => {
    const { servicio, activacion } = crear();
    activacion.send.mockRejectedValue(new Error('SMTP caído'));

    await expect(servicio.crearCuenta(dto(), ADMIN)).resolves.toBeDefined();
  });

  it.each([
    ['numeroDocumento', { documentoEnUso: true }],
    ['correo', { correoEnUso: true }],
    ['usuarioInstitucional', { usuarioEnUso: true }],
  ])(
    'HU28-E3: %s en uso responde 409 con el campo y no crea nada',
    async (campo, opciones) => {
      const { servicio, usuarios, activacion } = crear(opciones);

      const error = await servicio
        .crearCuenta(dto(), ADMIN)
        .catch((e: unknown) => e);

      expect(error).toBeInstanceOf(ConflictException);
      expect((error as ConflictException).getResponse()).toMatchObject({
        campo,
      });
      expect(usuarios.crearCuenta).not.toHaveBeenCalled();
      expect(activacion.send).not.toHaveBeenCalled();
    },
  );

  it('HU28-E3: la llave única gana la carrera y el 409 sigue nombrando el campo', async () => {
    const { servicio, activacion } = crear({
      carrera: new ConflictoDeRegistro('correo', 'Ya existe'),
    });

    const error = await servicio
      .crearCuenta(dto(), ADMIN)
      .catch((e: unknown) => e);

    expect((error as ConflictException).getResponse()).toMatchObject({
      campo: 'correo',
    });
    expect(activacion.send).not.toHaveBeenCalled();
  });
});

describe('crearCuentaSchema (HU28-E1, HU28-E2)', () => {
  const base = {
    numeroDocumento: '43512778',
    nombres: 'Liliana',
    apellidos: 'Gaviria Ochoa',
    correo: 'Liliana.Gaviria@IEstebanOchoa.edu.co',
    usuarioInstitucional: ' LGaviria ',
    rol: 'DOCENTE',
  };

  it('normaliza el correo y el usuario a minúsculas y pone CC por omisión', () => {
    const resultado = crearCuentaSchema.parse(base);
    expect(resultado).toMatchObject({
      tipoDocumento: 'CC',
      correo: 'liliana.gaviria@iestebanochoa.edu.co',
      usuarioInstitucional: 'lgaviria',
    });
  });

  it('HU28-E2: rechaza un usuario institucional de solo dígitos', () => {
    const resultado = crearCuentaSchema.safeParse({
      ...base,
      usuarioInstitucional: '43512778',
    });
    expect(resultado.success).toBe(false);
    expect(resultado.error?.issues[0]).toMatchObject({
      path: ['usuarioInstitucional'],
      message: 'El usuario institucional debe contener al menos una letra',
    });
  });

  it('no deja crear acudientes por aquí: esos los crea HU01', () => {
    expect(
      crearCuentaSchema.safeParse({ ...base, rol: 'ACUDIENTE' }).success,
    ).toBe(false);
  });
});

describe('buscarCuentasSchema (HU29-E1)', () => {
  it('sin filtros trae todo el personal, en la primera página', () => {
    expect(buscarCuentasSchema.parse({})).toEqual({ pagina: 1, porPagina: 20 });
  });

  it('combina rol, estado y búsqueda', () => {
    expect(
      buscarCuentasSchema.parse({
        rol: 'DOCENTE',
        estado: 'PENDIENTE_ACTIVACION',
        buscar: ' lili ',
      }),
    ).toMatchObject({
      rol: 'DOCENTE',
      estado: 'PENDIENTE_ACTIVACION',
      buscar: 'lili',
    });
  });

  it.each([{ rol: 'ACUDIENTE' }, { rol: 'RECTOR' }, { estado: 'BLOQUEADO' }])(
    'rechaza un filtro que no es del personal: %o',
    (filtro) => {
      expect(buscarCuentasSchema.safeParse(filtro).success).toBe(false);
    },
  );
});

describe('UsuariosService.fichaCuenta (HU29-E2)', () => {
  it('responde «Usuario no encontrado» si no es una cuenta del personal', async () => {
    const { servicio } = crear();
    await expect(servicio.fichaCuenta(UUID_NUEVA)).rejects.toThrow(
      new NotFoundException('Usuario no encontrado'),
    );
  });
});
