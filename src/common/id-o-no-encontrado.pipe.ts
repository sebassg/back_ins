import { NotFoundException, type PipeTransform } from '@nestjs/common';

/**
 * Como `UuidONoEncontradoPipe`, para las llaves numéricas (BIGINT) que salen
 * en la ruta, como la de un grupo: un identificador mal formado responde el
 * mismo 404 que uno inexistente. Se devuelve como texto, porque un BIGINT no
 * cabe en un `number`.
 */
export class IdONoEncontradoPipe implements PipeTransform<unknown, string> {
  constructor(private readonly mensaje: string) {}

  transform(valor: unknown): string {
    if (typeof valor !== 'string' || !/^[1-9]\d{0,17}$/.test(valor)) {
      throw new NotFoundException(this.mensaje);
    }
    return valor;
  }
}
