import { z } from 'zod';

/** Una fecha `YYYY-MM-DD` que existe en el calendario. */
export const fechaCalendario = z
  .string({ error: 'Fecha inválida' })
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Fecha inválida, use AAAA-MM-DD')
  .refine((valor) => {
    const [a, m, d] = valor.split('-').map(Number);
    const f = new Date(Date.UTC(a, m - 1, d));
    return (
      f.getUTCFullYear() === a &&
      f.getUTCMonth() === m - 1 &&
      f.getUTCDate() === d
    );
  }, 'Fecha inválida');
