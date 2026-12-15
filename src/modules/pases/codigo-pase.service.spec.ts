import { CodigoPaseService } from './codigo-pase.service.js';

const servicio = (secreto: string) =>
  new CodigoPaseService({ get: () => secreto } as never);
const UUID = '3f2b8a52-5a0e-4c1c-9f43-0f7c2f6b1a11';

describe('código del pase (HU04, RNF-02)', () => {
  const codigos = servicio('s'.repeat(48));

  it('reconoce los que firmó', () => {
    expect(codigos.leer(codigos.para(UUID))).toBe(UUID);
  });

  it.each([
    ['otro texto', 'https://ejemplo.com'],
    ['el identificador sin firma', UUID],
    ['una firma alterada', `RS1.${UUID}.${'A'.repeat(22)}`],
    ['un código firmado con otra clave', servicio('x'.repeat(48)).para(UUID)],
    [
      'el identificador cambiado',
      codigos.para(UUID).replace('3f2b8a52', '3f2b8a53'),
    ],
  ])('rechaza %s', (_caso, codigo) => {
    expect(codigos.leer(codigo)).toBeNull();
  });
});
