import { calcularMetrado, normalizarLinea, tipoSugerido, type LineaMetrado, type TipoCalculoMetrado } from './metrado.js';

const medida = (l: Partial<LineaMetrado>): LineaMetrado => ({ clase: 'MEDIDA', ...l });

describe('calcularMetrado (plan 21)', () => {
  it('primer ejemplo de la lámina: muro de soga', () => {
    const r = calcularMetrado({ tipo_calculo: 'AREA', lineas: [medida({ largo: 8.45, alto: 3.13 }), medida({ largo: 0, alto: 1.5 })] });
    expect(r).toMatchObject({ subtotal: 26.4485, total: 26.45, incompletas: 0, negativo: false });
    expect(r.lineas.map((l) => l.parcial)).toEqual([26.4485, 0]);
  });

  it('segundo ejemplo: grupos, filas sin longitud, parcial directo y factor 110 % (38.995 → 39.00)', () => {
    const r = calcularMetrado({
      tipo_calculo: 'AREA',
      factor_porcentaje: 110,
      lineas: [
        { clase: 'GRUPO', descripcion: 'CIMIENTOS CORRIDOS' },
        medida({ alto: 0.32 }),
        medida({ alto: 0.32 }),
        medida({ alto: 0.32 }),
        { clase: 'DIRECTO', parcial_directo: 5 },
        { clase: 'GRUPO', descripcion: 'ZAPATAS' },
        medida({ largo: 24, alto: 0.8 }),
        medida({ largo: 25, alto: 0.45 }),
      ],
    });
    expect(r).toMatchObject({ subtotal: 35.45, total: 39, incompletas: 3 });
    expect(r.lineas[0].parcial).toBe(5);
    expect(r.lineas[5].parcial).toBe(30.45);
    expect(r.lineas[1]).toEqual({ parcial: 0, incompleta: true });
  });

  it.each([
    [1.005, 1.01],
    [38.995, 39],
    [0.0049, 0],
    [0.005, 0.01],
  ])('redondea %d a %d sin error de coma flotante', (directo, total) => {
    expect(calcularMetrado({ tipo_calculo: 'AREA', lineas: [{ clase: 'DIRECTO', parcial_directo: directo }] }).total).toBe(total);
  });

  it('no redondea cada parcial: solo el total', () => {
    const linea = medida({ largo: 0.1, alto: 0.04 }); // 0.004 cada una
    expect(calcularMetrado({ tipo_calculo: 'AREA', lineas: [linea, linea, linea] }).total).toBe(0.01);
  });

  it('cada tipo multiplica lo suyo; «N.º de veces» vacío vale 1, salvo en el conteo', () => {
    const calcular = (tipo: TipoCalculoMetrado, l: LineaMetrado) => calcularMetrado({ tipo_calculo: tipo, lineas: [l] });
    const completa = medida({ veces: 2, largo: 3, ancho: 4, alto: 5 });
    expect(calcular('LONGITUD', completa).total).toBe(6);
    expect(calcular('AREA', completa).total).toBe(30);
    expect(calcular('VOLUMEN', completa).total).toBe(120);
    expect(calcular('CONTEO', completa).total).toBe(2);
    expect(calcular('LONGITUD', medida({ largo: 3 }))).toMatchObject({ total: 3, incompletas: 0 });
    expect(calcular('CONTEO', medida({}))).toMatchObject({ total: 0, incompletas: 1 });
  });

  it('un descuento resta y avisa si el total queda negativo', () => {
    const muro = medida({ largo: 10, alto: 3 });
    const puerta = medida({ largo: 0.9, alto: 2.1, es_descuento: true });
    expect(calcularMetrado({ tipo_calculo: 'AREA', lineas: [muro, puerta] })).toMatchObject({ total: 28.11, negativo: false });
    expect(calcularMetrado({ tipo_calculo: 'AREA', lineas: [puerta] })).toMatchObject({ total: -1.89, negativo: true });
  });

  it('sin líneas vale 0; sin factor, lo que mide', () => {
    expect(calcularMetrado({ tipo_calculo: 'AREA', lineas: [] })).toMatchObject({ total: 0, subtotal: 0, negativo: false });
    expect(calcularMetrado({ tipo_calculo: 'LONGITUD', factor_porcentaje: null, lineas: [medida({ largo: '12.3400' })] }).total).toBe(12.34);
  });

  it('rechaza una medida con más decimales de los admitidos', () => {
    expect(() => calcularMetrado({ tipo_calculo: 'LONGITUD', lineas: [medida({ largo: 1.23456 })] })).toThrow(RangeError);
  });
});

describe('normalizarLinea', () => {
  it('no guarda medidas que el tipo o la clase no usan', () => {
    const l = medida({ descripcion: ' MURO ', veces: 2, largo: 3, ancho: 4, alto: 5, parcial_directo: 9 });
    expect(normalizarLinea('AREA', l)).toEqual({
      clase: 'MEDIDA',
      descripcion: 'MURO',
      veces: '2',
      largo: '3',
      ancho: null,
      alto: '5',
      parcial_directo: null,
      es_descuento: false,
    });
    expect(normalizarLinea('AREA', { ...l, clase: 'GRUPO', es_descuento: true })).toMatchObject({ veces: null, largo: null, alto: null, es_descuento: false });
    expect(normalizarLinea('AREA', { ...l, clase: 'DIRECTO' })).toMatchObject({ largo: null, parcial_directo: '9' });
  });
});

describe('tipoSugerido', () => {
  it.each([
    ['m²', 'AREA'],
    ['M3', 'VOLUMEN'],
    ['ml', 'LONGITUD'],
    ['Metro cúbico', 'VOLUMEN'],
    ['UND', 'CONTEO'],
    ['GLB', 'CONTEO'],
  ])('%s → %s', (u, tipo) => {
    expect(tipoSugerido(null, u)).toBe(tipo);
  });
});
