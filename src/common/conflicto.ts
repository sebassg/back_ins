import { ConflictException, HttpStatus } from '@nestjs/common';

/**
 * Una llave única de la base de datos rechazó la escritura. Lleva el campo
 * para que el formulario pueda señalarlo (HU01-E3, HU28-E3); que eso sea un
 * 409 lo decide el servicio, no el repositorio.
 */
export class ConflictoDeRegistro extends Error {
  constructor(
    readonly campo: string,
    mensaje: string,
  ) {
    super(mensaje);
    this.name = 'ConflictoDeRegistro';
  }
}

/** Qué significa cada llave única cuando MariaDB la rechaza. */
export type MapaDeConflictos = Record<
  string,
  { campo: string; mensaje: string }
>;

/**
 * Traduce el error de llave duplicada (errno 1062) según el mapa del módulo.
 * Cubre la carrera entre dos registros simultáneos: las validaciones del
 * servicio son para dar un mensaje útil, la garantía es el índice único.
 */
export function comoConflicto(
  error: unknown,
  mapa: MapaDeConflictos,
): ConflictoDeRegistro | null {
  const { errno, message } =
    (error as { errno?: number; message?: string }) ?? {};
  if (errno !== 1062) {
    return null;
  }
  for (const [llave, { campo, mensaje }] of Object.entries(mapa)) {
    if (message?.includes(llave)) {
      return new ConflictoDeRegistro(campo, mensaje);
    }
  }
  return new ConflictoDeRegistro('', 'El registro duplica datos existentes');
}

/**
 * El 409 nombra el campo en conflicto: la aplicación lo necesita para marcarlo
 * en el formulario. Los campos faltantes ya los reporta el pipe de zod con un
 * 400 por campo.
 */
export function conflicto(campo: string, message: string): ConflictException {
  return new ConflictException({
    statusCode: HttpStatus.CONFLICT,
    message,
    campo,
  });
}
