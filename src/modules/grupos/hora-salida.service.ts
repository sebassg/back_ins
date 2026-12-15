import { Injectable } from '@nestjs/common';
import { CambiosHoraRepository, type VersionHorario } from './cambios-hora.repository.js';

/** La hora de salida de un grupo en una fecha, y de dónde sale. */
export interface HoraEfectiva {
  fecha: string;
  /** `HH:MM`, o `null` si ese día el grupo no tiene clase. */
  hora: string | null;
  /** La del horario semanal, aunque un cambio puntual la reemplace. */
  habitual: string | null;
  /** Si la hora viene de un cambio puntual (HU23). */
  cambio: boolean;
}

/** El día de la semana ISO 8601 (1 es lunes, 7 es domingo) de una fecha `YYYY-MM-DD`. */
export function diaDeSemana(fecha: string): number {
  const [a, m, d] = fecha.split('-').map(Number);
  const dia = new Date(Date.UTC(a, m - 1, d)).getUTCDay();
  return dia === 0 ? 7 : dia;
}

/** La hora del horario semanal que regía en esa fecha (RN-S54). */
export function horaHabitual(versiones: VersionHorario[], fecha: string): string | null {
  const dia = diaDeSemana(fecha);
  const version = versiones.find(
    (v) => v.dia === dia && v.desde <= fecha && (v.hasta === null || v.hasta >= fecha),
  );
  return version?.hora ?? null;
}

/**
 * **La hora de salida efectiva** de un grupo en una fecha (RN-S54): el cambio
 * puntual vigente de esa fecha (HU23) si lo hay; si no, el horario semanal que
 * regía ese día (HU36, HU38). El pase (HU04-E2), el plazo de una autorización
 * (HU05-E1) y el veredicto de la portería (HU06) se calculan contra ella:
 * nadie lee una hora de salida directamente de una tabla.
 */
@Injectable()
export class HoraSalidaService {
  constructor(private readonly cambios: CambiosHoraRepository) {}

  async efectivas(grupoId: string, fechas: string[]): Promise<HoraEfectiva[]> {
    if (fechas.length === 0) {
      return [];
    }
    const ordenadas = [...fechas].sort();
    const [versiones, vigentes] = await Promise.all([
      this.cambios.horarioEntre(grupoId, ordenadas[0], ordenadas.at(-1)!),
      this.cambios.vigentesEn(grupoId, fechas),
    ]);
    const porFecha = new Map(vigentes.map((c) => [c.fecha, c.hora]));
    return fechas.map((fecha) => {
      const habitual = horaHabitual(versiones, fecha);
      const puntual = porFecha.get(fecha);
      return { fecha, hora: puntual ?? habitual, habitual, cambio: puntual !== undefined };
    });
  }

  async efectiva(grupoId: string, fecha: string): Promise<HoraEfectiva> {
    const [hora] = await this.efectivas(grupoId, [fecha]);
    return hora;
  }
}
