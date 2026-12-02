import { z } from 'zod';
import { TIPOS_DOCUMENTO } from '../../usuarios/usuario.types.js';
import { PARENTESCOS } from '../estudiante.types.js';

/**
 * HU01-E2 pide impedir el guardado y «resaltar los campos faltantes»: cada
 * mensaje nombra el campo, porque es lo que la aplicación muestra junto a él.
 */
// El `error` del tipo cubre el campo que no llega: sin él, zod responde en
// inglés («Invalid input: expected string, received undefined»).
export const numeroDocumento = z
  .string({ error: 'Ingrese el número de documento' })
  .trim()
  .min(3, 'Ingrese el número de documento')
  .max(20, 'El número de documento no puede superar 20 caracteres');

export const nombres = z
  .string({ error: 'Ingrese los nombres' })
  .trim()
  .min(2, 'Ingrese los nombres')
  .max(100, 'Los nombres no pueden superar 100 caracteres');

export const apellidos = z
  .string({ error: 'Ingrese los apellidos' })
  .trim()
  .min(2, 'Ingrese los apellidos')
  .max(100, 'Los apellidos no pueden superar 100 caracteres');

// El correo se guarda en collation binaria, así que la aplicación lo normaliza
// a minúsculas: de lo contrario la misma dirección entraría dos veces.
export const correo = z
  .email({ error: 'Ingrese un correo electrónico válido' })
  .max(150, 'Ingrese un correo electrónico válido')
  .transform((valor) => valor.trim().toLowerCase());

export const telefono = z
  .string()
  .trim()
  .max(20, 'El teléfono no puede superar 20 caracteres')
  .optional();

export const tipoDocumento = z.enum(TIPOS_DOCUMENTO, {
  error: 'Seleccione un tipo de documento válido',
});

/** `YYYY-MM-DD`: la columna es DATE, sin hora ni zona. */
const fechaNacimiento = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'La fecha debe tener el formato AAAA-MM-DD')
  .optional();

const identificadorGrupo = z.coerce
  .number({ error: 'Seleccione el grupo del estudiante' })
  .int()
  .positive('Seleccione el grupo del estudiante');

/**
 * HU01-E1: un solo guardado con el menor, su acudiente titular y la
 * autorización de tratamiento de datos.
 *
 * `versionAviso` no se recibe del cliente: la estampa el servidor desde
 * VERSION_AVISO_PRIVACIDAD. Una constancia legal no puede depender de lo que
 * diga quien envía el formulario.
 */
export const registrarEstudianteSchema = z.object({
  tipoDocumento: tipoDocumento.default('RC'),
  numeroDocumento,
  nombres,
  apellidos,
  fechaNacimiento,
  grupoId: identificadorGrupo,
  acudiente: z.object(
    {
      tipoDocumento: tipoDocumento.default('CC'),
      numeroDocumento,
      nombres,
      apellidos,
      correo,
      telefono,
      parentesco: z.enum(PARENTESCOS, {
        error: 'Seleccione el parentesco del acudiente',
      }),
    },
    { error: 'Ingrese los datos del acudiente titular' },
  ),
  // Debe venir en true: es el consentimiento informado del menor y sin él no
  // hay registro (Ley 1581 de 2012).
  autorizacionTratamientoDatos: z.literal(true, {
    message: 'Debe registrar la autorización de tratamiento de datos del menor',
  }),
});
export type RegistrarEstudianteDto = z.infer<typeof registrarEstudianteSchema>;

/** HU03-E1: la ficha del estudiante. Solo cambia lo que llega. */
export const actualizarEstudianteSchema = z
  .object({
    nombres: nombres.optional(),
    apellidos: apellidos.optional(),
    fechaNacimiento,
    grupoId: identificadorGrupo.optional(),
    estado: z
      .enum(['ACTIVO', 'RETIRADO'], { error: 'Seleccione un estado válido' })
      .optional(),
  })
  .refine((datos) => Object.keys(datos).length > 0, {
    message: 'Indique al menos un dato que cambiar',
  });
export type ActualizarEstudianteDto = z.infer<
  typeof actualizarEstudianteSchema
>;

/** HU03-E2: datos de contacto del acudiente y estado de su vínculo. */
export const actualizarAcudienteSchema = z
  .object({
    correo: correo.optional(),
    // `null` borra el teléfono registrado; omitirlo lo deja como está.
    telefono: telefono.or(z.null()),
    parentesco: z
      .enum(PARENTESCOS, { error: 'Seleccione el parentesco del acudiente' })
      .optional(),
    estado: z
      .enum(['ACTIVO', 'INACTIVO'], { error: 'Seleccione un estado válido' })
      .optional(),
  })
  .refine((datos) => Object.keys(datos).length > 0, {
    message: 'Indique al menos un dato que cambiar',
  });
export type ActualizarAcudienteDto = z.infer<typeof actualizarAcudienteSchema>;

/** HU02-E1: «busca al estudiante por nombre o documento». */
export const buscarEstudiantesSchema = z.object({
  buscar: z.string().trim().max(100).optional(),
  grupoId: identificadorGrupo.optional(),
  pagina: z.coerce.number().int().min(1).default(1),
  porPagina: z.coerce.number().int().min(1).max(100).default(20),
});
export type BuscarEstudiantesDto = z.infer<typeof buscarEstudiantesSchema>;
