import { z } from 'zod';

const codigo = z.string().trim().min(1).max(200);
const documento = z
  .string()
  .trim()
  .regex(
    /^[A-Za-z0-9-]{3,20}$/,
    'Ingresa un número de documento de 3 a 20 caracteres, sin puntos ni espacios',
  );

/** HU06-E2: el código escaneado; HU06-E7: o el documento digitado. */
export const validarSchema = z
  .object({ codigo: codigo.optional(), documento: documento.optional() })
  .refine((v) => Boolean(v.codigo) !== Boolean(v.documento), {
    error: 'Envía el código escaneado o el documento del adulto',
  });
export type ValidarDto = z.infer<typeof validarSchema>;

/**
 * La confirmación repite lo que se validó: el servidor vuelve a decidir. Con
 * documento hace falta el estudiante, porque un adulto puede tener varios.
 */
export const entregarSchema = z
  .object({
    codigo: codigo.optional(),
    documento: documento.optional(),
    estudianteUuid: z.uuid({ error: 'Elige al estudiante' }).optional(),
    documentoCotejado: z.boolean().default(false),
  })
  .refine((v) => Boolean(v.codigo) !== Boolean(v.documento), {
    error: 'Envía el código escaneado o el documento del adulto',
  })
  .refine((v) => !v.documento || Boolean(v.estudianteUuid), {
    error: 'Elige al estudiante',
    path: ['estudianteUuid'],
  });
export type EntregarDto = z.infer<typeof entregarSchema>;
