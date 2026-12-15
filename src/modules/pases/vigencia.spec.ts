import { aTiempo, sumarMinutos } from './vigencia.js';

describe('vigencia del pase (HU04-E2) y plazo de la autorización (HU05-E1)', () => {
  it('suma el margen a la hora de salida sin pasar de la medianoche', () => {
    expect(sumarMinutos('12:00', 60)).toBe('13:00');
    expect(sumarMinutos('11:45', 30)).toBe('12:15');
    expect(sumarMinutos('23:30', 60)).toBe('23:59');
  });

  it('hoy exige las horas de anticipación; el límite exacto cuenta', () => {
    const hoy = '2026-12-14';
    expect(aTiempo(hoy, '12:00', hoy, '10:00', 2)).toBe(true);
    expect(aTiempo(hoy, '12:00', hoy, '10:01', 2)).toBe(false);
    expect(aTiempo('2026-12-15', '12:00', hoy, '23:00', 2)).toBe(true);
    expect(aTiempo('2026-12-13', '12:00', hoy, '08:00', 2)).toBe(false);
  });
});
