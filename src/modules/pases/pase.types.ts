import type { Parentesco } from '../estudiantes/estudiante.types.js';

export type TipoPase = 'TITULAR' | 'TERCERO' | 'EXCEPCION';

/** ENUM `pase_qr.estado`. «Vencido» no se guarda: se calcula (HU04-E2). */
export type EstadoPase = 'VIGENTE' | 'USADO' | 'REVOCADO';

/** Un adulto que puede retirar al estudiante. */
export interface Adulto {
  nombres: string;
  apellidos: string;
  tipoDocumento: string;
  numeroDocumento: string;
  parentesco: Parentesco;
}

export interface EstudianteDelPase {
  uuid: string;
  nombres: string;
  apellidos: string;
  grupo: string | null;
}

/** Un estudiante activo y su acudiente titular, con el vínculo activo. */
export interface Cargo {
  estudianteId: string;
  grupoId: string | null;
  estudiante: EstudianteDelPase;
  acudienteId: string;
  acudiente: Adulto;
}

/** Una fila de `pase_qr` con todo lo que la portería necesita para decidir. */
export interface PaseGuardado {
  id: string;
  uuid: string;
  tipo: TipoPase;
  jornada: string;
  estado: EstadoPase;
  usadoEn: Date | null;
  estudianteId: string;
  grupoId: string | null;
  estudiante: EstudianteDelPase;
  adulto: Adulto;
  /** El titular: quien porta el pase o quien autorizó al tercero. */
  titular: { nombre: string; numeroDocumento: string };
  /** El estudiante sigue activo y el titular lo sigue siendo. */
  vinculoVigente: boolean;
}

/** La entrega de un estudiante en una jornada, si ya se hizo (HU06). */
export interface EntregaHecha {
  estudianteId: string;
  paseId: string;
  momento: Date;
  adulto: string;
  tipo: TipoPase;
  manual: boolean;
}

/** Hasta cuándo sirve un pase en una jornada. */
export interface Vigencia {
  /** La hora de salida efectiva del grupo (RN-S54). */
  horaSalida: string;
  /** Esa hora más el margen de la fila (D-35). */
  validoHasta: string;
}

export type EstadoPaseVisible =
  'VIGENTE' | 'USADO' | 'VENCIDO' | 'BLOQUEADO' | 'SIN_CLASE';

/** HU04: lo que ve el acudiente de cada estudiante a su cargo. */
export interface PaseDeHoy {
  estado: EstadoPaseVisible;
  /** Lo que lleva el QR; solo si está vigente. */
  codigo: string | null;
  jornada: string;
  vigencia: Vigencia | null;
  /** HU04-E3: cuándo y a quién se entregó. */
  entrega: { momento: string; adulto: string } | null;
  estudiante: EstudianteDelPase;
  portador: Adulto;
}

export type EstadoAutorizacion = 'VIGENTE' | 'USADA' | 'CANCELADA' | 'VENCIDA';

/** HU05-E7: una autorización, como la ve el titular que la otorgó. */
export interface Autorizacion {
  uuid: string;
  fecha: string;
  estado: EstadoAutorizacion;
  tercero: Adulto;
  estudiante: EstudianteDelPase;
  usadaEn: string | null;
}

/** HU05-E4: el pase temporal, para mostrarlo o compartirlo. */
export interface PaseDeTercero extends Autorizacion {
  codigo: string | null;
  vigencia: Vigencia | null;
}

/** HU05-E2: un día del calendario, decidido por el servidor. */
export interface DiaDeVentana {
  fecha: string;
  /** Hora de salida efectiva, o `null` si ese día no hay clase. */
  horaSalida: string | null;
  disponible: boolean;
  motivo: 'SIN_CLASE' | 'FUERA_DE_PLAZO' | null;
}

export interface Ventana {
  dias: number;
  horasAntes: number;
  fechas: DiaDeVentana[];
}
