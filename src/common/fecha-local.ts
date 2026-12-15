/**
 * La institución vive en la hora de Colombia, y la conexión a la base de datos
 * está en UTC (`timezone: 'Z'`). «Hoy» y «mañana» se calculan aquí, en la hora
 * local, y se pasan a SQL como fechas `YYYY-MM-DD`: con `CURDATE()` la base
 * diría que ya es mañana a partir de las 7 de la noche.
 */
const ZONA = 'America/Bogota';

const formato = new Intl.DateTimeFormat('en-CA', {
  timeZone: ZONA,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/** La fecha local de la institución, `YYYY-MM-DD`. */
export function hoyLocal(ahora: Date = new Date()): string {
  return formato.format(ahora);
}

/** Suma días a una fecha `YYYY-MM-DD`, sin pasar por la zona horaria. */
export function sumarDias(fecha: string, dias: number): string {
  const [anio, mes, dia] = fecha.split('-').map(Number);
  return new Date(Date.UTC(anio, mes - 1, dia + dias))
    .toISOString()
    .slice(0, 10);
}

const formatoHora = new Intl.DateTimeFormat('en-GB', {
  timeZone: ZONA,
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

/** La hora local de la institución, `HH:MM`. */
export function horaLocal(ahora: Date): string {
  return formatoHora.format(ahora);
}
