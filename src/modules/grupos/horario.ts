import type { DiaDeClase } from './grupo.types.js';

/** Las letras de los días, como en el diseño (F6: «L–J 12:00 · V 11:00»). */
const LETRAS = ['', 'L', 'M', 'M', 'J', 'V', 'S', 'D'];

/**
 * HU36-E2: el nombre se compara sin mayúsculas ni espacios de sobra. Los
 * espacios se normalizan aquí, antes de guardar; las mayúsculas las ignora la
 * collation de `uq_grupo_nombre`, que es la garantía.
 */
export function normalizarNombre(nombre: string): string {
  return nombre.trim().replace(/\s+/g, ' ');
}

/** El horario ordenado de lunes a sábado. */
export function ordenar(horario: DiaDeClase[]): DiaDeClase[] {
  return [...horario].sort((a, b) => a.dia - b.dia);
}

/**
 * HU37-E1: el horario resumido agrupa los días consecutivos con la misma
 * hora: `L–J 12:00 · V 11:00`. Un día suelto va solo: `L 12:00 · M 11:00`.
 */
export function resumirHorario(horario: DiaDeClase[]): string {
  const tramos: { desde: number; hasta: number; hora: string }[] = [];
  for (const { dia, hora } of ordenar(horario)) {
    const ultimo = tramos.at(-1);
    if (ultimo && ultimo.hora === hora && ultimo.hasta === dia - 1) {
      ultimo.hasta = dia;
    } else {
      tramos.push({ desde: dia, hasta: dia, hora });
    }
  }
  return tramos
    .map(({ desde, hasta, hora }) =>
      desde === hasta
        ? `${LETRAS[desde]} ${hora}`
        : `${LETRAS[desde]}–${LETRAS[hasta]} ${hora}`,
    )
    .join(' · ');
}

/**
 * La hora de referencia que se guarda en `grupo.hora_salida`: la más
 * frecuente del horario; en un empate, la del primer día de la semana.
 */
export function horaDeReferencia(horario: DiaDeClase[]): string {
  const veces = new Map<string, number>();
  for (const { hora } of ordenar(horario)) {
    veces.set(hora, (veces.get(hora) ?? 0) + 1);
  }
  let mejor = '';
  let maximo = 0;
  for (const [hora, n] of veces) {
    if (n > maximo) {
      mejor = hora;
      maximo = n;
    }
  }
  return mejor;
}

/** Dos horarios son iguales si tienen los mismos días a las mismas horas. */
export function mismoHorario(a: DiaDeClase[], b: DiaDeClase[]): boolean {
  const clave = (h: DiaDeClase[]) =>
    ordenar(h)
      .map(({ dia, hora }) => `${dia}@${hora}`)
      .join(',');
  return clave(a) === clave(b);
}
