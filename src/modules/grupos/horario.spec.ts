import { sumarDias } from '../../common/fecha-local.js';
import { crearGrupoSchema } from './dto/grupo.dto.js';
import {
  horaDeReferencia,
  mismoHorario,
  normalizarNombre,
  resumirHorario,
} from './horario.js';

const LV = (hora: string) => [1, 2, 3, 4, 5].map((dia) => ({ dia, hora }));

describe('Horario semanal del grupo', () => {
  it('HU37-E1: agrupa los días consecutivos con la misma hora', () => {
    expect(resumirHorario(LV('12:00'))).toBe('L–V 12:00');
    expect(
      resumirHorario([{ dia: 5, hora: '11:00' }, ...LV('12:00').slice(0, 4)]),
    ).toBe('L–J 12:00 · V 11:00');
    expect(
      resumirHorario([
        { dia: 1, hora: '12:00' },
        { dia: 3, hora: '12:00' },
      ]),
    ).toBe('L 12:00 · M 12:00');
  });

  it('la hora de referencia es la más frecuente; en empate, la del primer día', () => {
    expect(
      horaDeReferencia([...LV('12:00').slice(0, 4), { dia: 5, hora: '11:00' }]),
    ).toBe('12:00');
    expect(
      horaDeReferencia([
        { dia: 2, hora: '13:00' },
        { dia: 1, hora: '12:00' },
      ]),
    ).toBe('12:00');
  });

  it('compara horarios por día y hora, sin confundir martes con miércoles', () => {
    expect(mismoHorario(LV('12:00'), [...LV('12:00')].reverse())).toBe(true);
    expect(
      mismoHorario([{ dia: 2, hora: '12:00' }], [{ dia: 3, hora: '12:00' }]),
    ).toBe(false);
  });

  it('HU36-E2: normaliza los espacios de sobra del nombre', () => {
    expect(normalizarNombre('  Transición   A ')).toBe('Transición A');
  });

  it('suma días a una fecha local, también al cambiar de mes', () => {
    expect(sumarDias('2026-12-31', 1)).toBe('2027-01-01');
  });
});

describe('crearGrupoSchema (HU36)', () => {
  it('HU36-E3: sin días de clase pide marcar al menos uno', () => {
    const r = crearGrupoSchema.safeParse({ nombre: 'Jardín A', horario: [] });
    expect(r.success).toBe(false);
    expect(r.error?.issues[0].message).toBe('Marca al menos un día de clase');
  });

  it('acepta un día marcado sin hora: el servicio lo señala por día', () => {
    const r = crearGrupoSchema.safeParse({
      nombre: '  Jardín   A ',
      horario: [{ dia: 1, hora: '' }],
    });
    expect(r.success).toBe(true);
    expect(r.data?.nombre).toBe('Jardín A');
  });

  it('rechaza el domingo y los días repetidos', () => {
    expect(
      crearGrupoSchema.safeParse({
        nombre: 'Jardín A',
        horario: [{ dia: 7, hora: '12:00' }],
      }).success,
    ).toBe(false);
    expect(
      crearGrupoSchema.safeParse({
        nombre: 'Jardín A',
        horario: [
          { dia: 1, hora: '12:00' },
          { dia: 1, hora: '11:00' },
        ],
      }).success,
    ).toBe(false);
  });

  it('el nombre tiene entre 3 y 40 caracteres', () => {
    const r = crearGrupoSchema.safeParse({
      nombre: ' A ',
      horario: LV('12:00'),
    });
    expect(r.error?.issues[0].message).toBe(
      'El nombre debe tener entre 3 y 40 caracteres',
    );
  });
});
