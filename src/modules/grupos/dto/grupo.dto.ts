import { z } from 'zod';

/** HU36: 3 a 40 caracteres, contados después de normalizar los espacios. */
export const nombreGrupo = z
  .string({ error: 'Ingrese el nombre del grupo' })
  .transform((nombre) => nombre.trim().replace(/\s+/g, ' '))
  .pipe(
    z
      .string()
      .min(3, 'El nombre debe tener entre 3 y 40 caracteres')
      .max(40, 'El nombre debe tener entre 3 y 40 caracteres'),
  );

/**
 * Un día marcado. La hora puede llegar vacía: el servicio la señala día por
 * día (HU36-E3) en vez de rechazar todo el cuerpo con un mensaje genérico.
 * No se valida contra una jornada ni un horario escolar (decisión del
 * 2026-12-01).
 */
const diaDeClase = z.object({
  dia: z
    .number({ error: 'Día de clase inválido' })
    .int('Día de clase inválido')
    .min(1, 'Día de clase inválido')
    .max(6, 'Los días de clase van de lunes a sábado'),
  hora: z
    .string()
    .trim()
    .regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Hora inválida, use HH:MM')
    .or(z.literal(''))
    .nullish(),
});

/** HU36-E3, RN-S55: al menos un día de clase. */
export const horarioSemanal = z
  .array(diaDeClase, { error: 'Marca al menos un día de clase' })
  .min(1, 'Marca al menos un día de clase')
  .refine(
    (dias) => new Set(dias.map((d) => d.dia)).size === dias.length,
    'Cada día de clase va una sola vez',
  );

export const crearGrupoSchema = z.object({
  nombre: nombreGrupo,
  horario: horarioSemanal,
  /** HU36-E1: la titular es opcional al crear. */
  docenteUuid: z.uuid('Docente inválida').nullish(),
});
export type CrearGrupoDto = z.infer<typeof crearGrupoSchema>;

/** HU38-E1: el nombre. */
export const editarGrupoSchema = z.object({ nombre: nombreGrupo });
export type EditarGrupoDto = z.infer<typeof editarGrupoSchema>;

/** HU38-E2: el horario semanal nuevo, que rige desde mañana. */
export const cambiarHorarioSchema = z.object({ horario: horarioSemanal });
export type CambiarHorarioDto = z.infer<typeof cambiarHorarioSchema>;

/** HU32-E1: la titular del grupo. */
export const asignarDocenteSchema = z.object({
  docenteUuid: z.uuid('Docente inválida'),
});
export type AsignarDocenteDto = z.infer<typeof asignarDocenteSchema>;
