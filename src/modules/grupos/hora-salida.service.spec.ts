import { diaDeSemana, HoraSalidaService, horaHabitual } from './hora-salida.service.js';
import type { VersionHorario } from './cambios-hora.repository.js';

// Transición A: L–J 12:00 · V 11:00 hasta el 14 dic; desde el 15, el viernes a las 10:30.
const VERSIONES: VersionHorario[] = [
  ...[1, 2, 3, 4].map((dia) => ({ dia, hora: '12:00', desde: '2026-12-01', hasta: null })),
  { dia: 5, hora: '11:00', desde: '2026-12-01', hasta: '2026-12-14' },
  { dia: 5, hora: '10:30', desde: '2026-12-15', hasta: null },
];

describe('hora de salida efectiva (RN-S54)', () => {
  it('lee el día de la semana ISO de una fecha', () => {
    expect(diaDeSemana('2026-12-14')).toBe(1); // lunes
    expect(diaDeSemana('2026-12-19')).toBe(6); // sábado
    expect(diaDeSemana('2026-12-20')).toBe(7); // domingo
  });

  it('toma la versión del horario semanal que regía ese día', () => {
    expect(horaHabitual(VERSIONES, '2026-12-11')).toBe('11:00');
    expect(horaHabitual(VERSIONES, '2026-12-18')).toBe('10:30');
    expect(horaHabitual(VERSIONES, '2026-12-16')).toBe('12:00');
    expect(horaHabitual(VERSIONES, '2026-12-19')).toBeNull();
  });

  it('un cambio puntual vigente prevalece sobre el horario semanal (HU23)', async () => {
    const cambios = {
      horarioEntre: vi.fn().mockResolvedValue(VERSIONES),
      vigentesEn: vi.fn().mockResolvedValue([{ fecha: '2026-12-17', hora: '10:00' }]),
    };
    const servicio = new HoraSalidaService(cambios as never);

    const horas = await servicio.efectivas('1', ['2026-12-18', '2026-12-17', '2026-12-20']);

    expect(horas).toEqual([
      { fecha: '2026-12-18', hora: '10:30', habitual: '10:30', cambio: false },
      { fecha: '2026-12-17', hora: '10:00', habitual: '12:00', cambio: true },
      { fecha: '2026-12-20', hora: null, habitual: null, cambio: false },
    ]);
    expect(cambios.horarioEntre).toHaveBeenCalledWith('1', '2026-12-17', '2026-12-20');
  });
});
