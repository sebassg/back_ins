import { Injectable } from '@nestjs/common';

/**
 * Las restricciones de custodia (EP02) vistas desde el pase, la autorización
 * y la portería (HU04-E4, HU05-E4, HU06). HU07 no tiene sprint definido
 * (D-34): hasta que exista, nadie tiene restricciones. Cuando llegue, solo
 * cambia el proveedor de `RestriccionesModule`.
 */
export abstract class RestriccionesPort {
  /** De estos estudiantes, los que esa persona no puede recoger. */
  abstract bloqueados(
    numeroDocumento: string,
    estudianteIds: string[],
  ): Promise<Set<string>>;

  /** De estos estudiantes, los que tienen alguna restricción activa. */
  abstract conRestriccion(estudianteIds: string[]): Promise<Set<string>>;
}

@Injectable()
export class SinRestricciones extends RestriccionesPort {
  bloqueados(): Promise<Set<string>> {
    return Promise.resolve(new Set());
  }

  conRestriccion(): Promise<Set<string>> {
    return Promise.resolve(new Set());
  }
}
