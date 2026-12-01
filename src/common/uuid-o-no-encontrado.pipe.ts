import { NotFoundException, type PipeTransform } from '@nestjs/common';
import { z } from 'zod';

const uuid = z.uuid();

/**
 * Valida un identificador de la ruta y, si no tiene forma de UUID, responde
 * 404 con el mismo mensaje que un identificador inexistente (HU02-E3): quien
 * escribe un enlace a mano no aprende si ese identificador existió alguna vez.
 * Un 400 «identificador inválido» sí distinguiría los dos casos.
 */
export class UuidONoEncontradoPipe implements PipeTransform<unknown, string> {
  constructor(private readonly mensaje: string) {}

  transform(valor: unknown): string {
    const resultado = uuid.safeParse(valor);
    if (!resultado.success) throw new NotFoundException(this.mensaje);
    return resultado.data;
  }
}
