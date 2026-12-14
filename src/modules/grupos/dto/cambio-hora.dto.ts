import { z } from 'zod';

/** Los motivos del catálogo de EP05. */
export const MOTIVOS_CAMBIO = [
  'FESTIVIDAD',
  'REUNION_DOCENTES',
  'TERMINO_ANTICIPADO',
  'JORNADA_PEDAGOGICA',
  'OTRO',
] as const;
export type MotivoCambio = (typeof MOTIVOS_CAMBIO)[number];

/** Una fecha `YYYY-MM-DD` que existe en el calendario. */
const fecha = z
  .string({ error: 'Fecha inválida' })
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Fecha inválida, use AAAA-MM-DD')
  .refine((valor) => {
    const [a, m, d] = valor.split('-').map(Number);
    const f = new Date(Date.UTC(a, m - 1, d));
    return f.getUTCFullYear() === a && f.getUTCMonth() === m - 1 && f.getUTCDate() === d;
  }, 'Fecha inválida');

/**
 * HU23-E1, E2: uno o varios días desde hoy (que no hayan pasado lo decide el
 * servicio, que sabe qué día es hoy en Colombia), la hora nueva, el motivo y,
 * si el motivo es «otro», su detalle. Los mensajes son los del catálogo de EP05.
 */
export const registrarCambioHoraSchema = z
  .object({
    fechas: z
      .array(fecha, { error: 'Elige al menos un día' })
      .min(1, 'Elige al menos un día')
      .max(60, 'Elige como máximo 60 días')
      .refine((f) => new Set(f).size === f.length, 'Cada día va una sola vez'),
    hora: z
      .string({ error: 'Indica la nueva hora de salida' })
      .trim()
      .regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Indica la nueva hora de salida (HH:MM)'),
    motivo: z.enum(MOTIVOS_CAMBIO, { error: 'Indica el motivo del cambio' }),
    detalle: z
      .string()
      .trim()
      .max(200, 'Describe el motivo en máximo 200 caracteres')
      .nullish(),
  })
  .superRefine((dto, ctx) => {
    if (dto.motivo === 'OTRO' && (dto.detalle ?? '').length < 10) {
      ctx.addIssue({
        code: 'custom',
        path: ['detalle'],
        message: 'Describe el motivo (mínimo 10 caracteres)',
      });
    }
  });
export type RegistrarCambioHoraDto = z.infer<typeof registrarCambioHoraSchema>;
