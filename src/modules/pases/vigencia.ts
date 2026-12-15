/** `HH:MM` → minutos desde la medianoche. */
export function enMinutos(hora: string): number {
  const [h, m] = hora.split(':').map(Number);
  return h * 60 + m;
}

/** Suma minutos a una hora sin pasar de la medianoche: el pase es de un día. */
export function sumarMinutos(hora: string, minutos: number): string {
  const total = Math.min(Math.max(enMinutos(hora) + minutos, 0), 23 * 60 + 59);
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}

/**
 * HU05-E1: si a las `ahora` de `hoy` todavía faltan `horasAntes` para la
 * salida de `fecha`. El límite exacto cuenta como a tiempo.
 */
export function aTiempo(
  fecha: string,
  horaSalida: string,
  hoy: string,
  ahora: string,
  horasAntes: number,
): boolean {
  if (fecha !== hoy) {
    return fecha > hoy;
  }
  return enMinutos(ahora) <= enMinutos(horaSalida) - horasAntes * 60;
}
