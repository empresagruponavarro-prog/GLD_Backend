import { nombreUnion } from './nombre-union.js';

describe('nombreUnion', () => {
  it('junta los nombres en el orden recibido', () => {
    expect(nombreUnion(['ENCHAPE', 'CIVIL'])).toEqual({ nombre: 'ENCHAPE + CIVIL', recortado: false });
    expect(nombreUnion(['CIVIL', 'ENCHAPE', 'PINTURA']).nombre).toBe('CIVIL + ENCHAPE + PINTURA');
  });

  it('no repite las partes de un nombre ya compuesto', () => {
    expect(nombreUnion(['CIVIL', 'CIVIL + ENCHAPE']).nombre).toBe('CIVIL + ENCHAPE');
    expect(nombreUnion(['ENCHAPE + CIVIL', 'civil', ' PINTURA ']).nombre).toBe('ENCHAPE + CIVIL + PINTURA');
  });

  it('no separa un «+» que forma parte del nombre', () => {
    expect(nombreUnion(['TUBERIA C+P', 'CIVIL']).nombre).toBe('TUBERIA C+P + CIVIL');
  });

  it('recorta a 120 caracteres, avisa y no deja un «+» al final', () => {
    const largo = 'A'.repeat(117);
    expect(nombreUnion([largo, 'CIVIL'])).toEqual({ nombre: largo, recortado: true });
    const r = nombreUnion(['B'.repeat(80), 'C'.repeat(80)]);
    expect(r.recortado).toBe(true);
    expect(r.nombre).toHaveLength(120);
  });
});
