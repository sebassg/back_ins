import { z } from 'zod';
import {
  apellidos,
  correo,
  nombres,
  numeroDocumento,
  telefono,
  tipoDocumento,
} from '../../estudiantes/dto/estudiante.dto.js';
import { ESTADOS_USUARIO } from '../usuario.types.js';

/**
 * HU28-E2: el usuario institucional no puede ser solo dígitos. Hay una sola
 * puerta de acceso y el acudiente entra con su número de documento; un usuario
 * de solo dígitos podría coincidir con el documento de otra persona (RN-S11).
 *
 * Se guarda en minúsculas porque la columna es de collation binaria: sin eso,
 * «LGaviria» y «lgaviria» serían dos cuentas distintas.
 */
export const usuarioInstitucional = z
  .string({ error: 'Ingrese el usuario institucional' })
  .trim()
  .toLowerCase()
  .min(3, 'El usuario institucional debe tener entre 3 y 20 caracteres')
  .max(20, 'El usuario institucional debe tener entre 3 y 20 caracteres')
  .regex(
    /^[a-z0-9._-]+$/,
    'El usuario institucional solo puede tener letras, números, punto, guion y guion bajo',
  )
  .regex(/[a-z]/, 'El usuario institucional debe contener al menos una letra');

/** HU28-E1: el personal se crea con su rol; los acudientes los crea HU01. */
export const ROLES_DE_PERSONAL = ['DOCENTE', 'ADMINISTRATIVO'] as const;

export const crearCuentaSchema = z.object({
  tipoDocumento: tipoDocumento.default('CC'),
  numeroDocumento,
  nombres,
  apellidos,
  correo,
  usuarioInstitucional,
  telefono,
  rol: z.enum(ROLES_DE_PERSONAL, {
    error: 'Elija el rol: docente o personal administrativo',
  }),
});
export type CrearCuentaDto = z.infer<typeof crearCuentaSchema>;

/**
 * HU29-E1: filtros por rol y por estado, que se combinan con la búsqueda por
 * nombre, documento o usuario; paginada.
 */
export const buscarCuentasSchema = z.object({
  rol: z
    .enum(ROLES_DE_PERSONAL, { error: 'El rol del filtro no es válido' })
    .optional(),
  estado: z
    .enum(ESTADOS_USUARIO, { error: 'El estado del filtro no es válido' })
    .optional(),
  buscar: z.string().trim().max(100).optional(),
  pagina: z.coerce.number().int().min(1).default(1),
  porPagina: z.coerce.number().int().min(1).max(100).default(20),
});
export type BuscarCuentasDto = z.infer<typeof buscarCuentasSchema>;
