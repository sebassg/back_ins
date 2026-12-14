import type { Grupo } from '../estudiantes/estudiante.types.js';

/** Un día de clase del horario semanal: ISO 8601 (1 es lunes) y `HH:MM`. */
export interface DiaDeClase {
  dia: number;
  hora: string;
}

/** La docente titular, tal como se muestra en el grupo (HU32-E1). */
export interface Titular {
  uuid: string;
  nombres: string;
  apellidos: string;
}

/**
 * HU37-E1: un grupo en el listado. Conserva `jornada` y `horaSalida` (la hora
 * de referencia) para el selector de grupo de HU01, que ya los lee.
 */
export interface GrupoResumen extends Grupo {
  /** El horario vigente hoy, de lunes a sábado. */
  horario: DiaDeClase[];
  /** `L–J 12:00 · V 11:00`. */
  horarioResumido: string;
  docente: Titular | null;
  /** Estudiantes en estado ACTIVO. */
  estudiantes: number;
}

/** Un estudiante activo del grupo, sin datos sensibles del menor. */
export interface EstudianteDelGrupo {
  uuid: string;
  nombres: string;
  apellidos: string;
}

/** Una entrada del historial del grupo (HU38-E5), leída de `auditoria`. */
export interface CambioDelGrupo {
  accion: string;
  fecha: string;
  autor: string | null;
  detalle: Record<string, unknown> | null;
}

/**
 * HU23: un cambio puntual de la hora de salida para una fecha. Prevalece sobre
 * el horario semanal ese día (RN-S54).
 */
export interface CambioPuntual {
  /** Común a las fechas que se registraron juntas. */
  cambio: string;
  fecha: string;
  hora: string;
  horaAnterior: string;
  motivo: string;
  detalle: string | null;
  autor: string | null;
}

/** HU37-E2: el detalle de un grupo. */
export interface GrupoDetalle extends GrupoResumen {
  /** El horario que rige desde mañana, si el personal lo cambió (HU38-E2). */
  horarioProgramado: { vigenteDesde: string; horario: DiaDeClase[] } | null;
  /** HU23, HU37-E2: los cambios puntuales de hoy en adelante. */
  proximosCambios: CambioPuntual[];
  listaEstudiantes: EstudianteDelGrupo[];
  historial: CambioDelGrupo[];
}
