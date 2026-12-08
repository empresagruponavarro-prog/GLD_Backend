import { PAQUETE, SUBPARTIDA, validarLineasDeAvance, type LineaDeAvance } from './validar-avance-semana.js';

const validos = new Set([1, 2]);
const validar = (lineas: LineaDeAvance[], otras: Array<[number, number]> = []) => validarLineasDeAvance(lineas, validos, new Map(otras), PAQUETE);

describe('Validación del avance de una semana (RV-07, RV-09)', () => {
  it('acepta de 0 a 100, vacío (borra) y una suma de hasta 100,5', () => {
    expect(() => validar([{ id: 1, avance: 0 }, { id: 2, avance: null }])).not.toThrow();
    expect(() => validar([{ id: 1, avance: 40.5 }], [[1, 60]])).not.toThrow();
  });

  it.each([
    [[{ id: 3, avance: 10 }], 'El paquete 3 no pertenece a esta obra'],
    [[{ id: 1, avance: 10 }, { id: 1, avance: 5 }], 'El paquete 1 viene repetido'],
    [[{ id: 1, avance: 101 }], 'El avance del paquete 1 debe ser un número de 0 a 100'],
    [[{ id: 1, avance: -1 }], 'debe ser un número de 0 a 100'],
    [[{ id: 1, avance: 0.5 }], 'es menor a 1'],
  ])('rechaza %o', (lineas, mensaje) => {
    expect(() => validar(lineas)).toThrow(mensaje);
  });

  it('la suma de las semanas no pasa de 100', () => {
    expect(() => validar([{ id: 1, avance: 41 }], [[1, 60]])).toThrow('El paquete 1 sumaría 101%');
  });

  it('nombra lo que se está registrando', () => {
    expect(() => validarLineasDeAvance([{ id: 9, avance: 1 }], validos, new Map(), SUBPARTIDA)).toThrow('La subpartida 9 no pertenece a esta obra');
  });
});
