import type {
  Adulto,
  EstudianteDelPase,
  TipoPase,
  Vigencia,
} from '../pases/pase.types.js';

/** Los veredictos de la portería (HU06-E2 a E6; RESTRICCION es de HU11). */
export type ResultadoValidacion =
  'AUTORIZADO' | 'PASE_USADO' | 'NO_AUTORIZADO' | 'VENCIDO' | 'RESTRICCION';

export interface Veredicto {
  resultado: ResultadoValidacion;
  /** Por qué, en una frase que la docente puede leer en voz alta. */
  motivo: string;
  /** HU06-E8: se digitó el documento. */
  manual: boolean;
  tipo: TipoPase | null;
  adulto: Adulto | null;
  /** El titular que autorizó al tercero (HU06-E3). */
  autorizo: string | null;
  estudiante: EstudianteDelPase | null;
  /** HU06-E4: la hora de la entrega anterior. */
  entregadoEn: string | null;
}

export interface EntregaRegistrada {
  uuid: string;
  momento: string;
  estudiante: EstudianteDelPase;
  adulto: string;
  tipo: TipoPase;
  manual: boolean;
}

/** HU06-E1: un estudiante en la lista de salida. */
export interface EstudianteEnSalida {
  uuid: string;
  nombres: string;
  apellidos: string;
  estado: 'PRESENTE' | 'ENTREGADO';
  entrega: {
    momento: string;
    adulto: string;
    tipo: TipoPase;
    manual: boolean;
  } | null;
  /** Novedades: terceros autorizados para hoy y restricción activa. */
  terceros: string[];
  restriccion: boolean;
}

export interface SalidaDelGrupo {
  grupo: { id: string; nombre: string };
  jornada: string;
  /** `null` si hoy no hay clase. */
  vigencia: Vigencia | null;
  entregados: number;
  total: number;
  estudiantes: EstudianteEnSalida[];
}
