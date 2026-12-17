import { z } from 'zod';
import { fechaCalendario } from '../../../common/fecha.schema.js';
import { correo } from '../../estudiantes/dto/estudiante.dto.js';
import { PARENTESCOS } from '../../estudiantes/estudiante.types.js';

/** Un tercero es un adulto: sin TI ni RC (HU05, «Datos y validaciones»). */
export const DOCUMENTOS_DE_ADULTO = ['CC', 'CE', 'PA', 'PEP'] as const;

const nombre = (mensaje: string) =>
  z.string({ error: mensaje }).trim().min(2, mensaje).max(100, mensaje);

const estudiante = z.uuid({ error: 'Elige al estudiante' });

/** HU05-E1. Que la fecha esté dentro del plazo lo decide el servicio. */
export const registrarAutorizacionSchema = z.object({
  estudianteUuid: estudiante,
  fecha: fechaCalendario,
  nombres: nombre('Ingresa los nombres del tercero'),
  apellidos: nombre('Ingresa los apellidos del tercero'),
  tipoDocumento: z
    .enum(DOCUMENTOS_DE_ADULTO, { error: 'Elige el tipo de documento' })
    .default('CC'),
  numeroDocumento: z
    .string({ error: 'Ingresa el número de documento' })
    .trim()
    .regex(
      /^[A-Za-z0-9-]{3,20}$/,
      'Ingresa un número de documento de 3 a 20 caracteres, sin puntos ni espacios',
    ),
  parentesco: z.enum(PARENTESCOS, { error: 'Elige el parentesco' }),
  /** HU23-E3: solo para avisarle un cambio de hora de ese día. */
  correo: correo.optional(),
});
export type RegistrarAutorizacionDto = z.infer<
  typeof registrarAutorizacionSchema
>;

/** HU05-E2. */
export const ventanaSchema = z.object({ estudianteUuid: estudiante });
export type VentanaDto = z.infer<typeof ventanaSchema>;
