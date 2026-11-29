import { armarAdjudicado, armarAdjudicadoPorPaquete, importes, situacionAdjudicado, type FilaAdjudicado, type PaqueteDelAdjudicado } from './adjudicado.js';

const fila = (o: Partial<FilaAdjudicado>): FilaAdjudicado => ({
  id_fase: 1,
  fase: 'ACABADOS',
  id_subfase: 10,
  subfase: 'PINTURA',
  id_item: 100,
  codigo: 'P-1',
  descripcion: 'PINTURA LATEX',
  unidad: 'M2',
  cantidad: 10,
  pu_meta: 5,
  proveedor: null,
  pu_adjudicado: null,
  sin_tipo_cambio: false,
  ...o,
});

describe('importes', () => {
  it('diferencia y % sobre el Meta', () => {
    expect(importes(100, 90)).toEqual({ meta: 100, adjudicado: 90, diferencia: -10, diferencia_pct: -10 });
    expect(importes(80, 100)).toEqual({ meta: 80, adjudicado: 100, diferencia: 20, diferencia_pct: 25 });
  });

  it('con Meta 0 no hay % (no se divide)', () => {
    expect(importes(0, 12.5).diferencia_pct).toBeNull();
  });
});

describe('armarAdjudicado', () => {
  it('un ítem adjudicado vale su oferta; el que no tiene ganador vale el Meta (diferencia 0)', () => {
    const r = armarAdjudicado([
      fila({ id_item: 1, cantidad: 10, pu_meta: 5, pu_adjudicado: 4.5, proveedor: 'A' }),
      fila({ id_item: 2, cantidad: 2, pu_meta: 15 }),
    ]);
    const [a, b] = r.fases[0].subfases[0].items;
    expect(a).toMatchObject({ meta: 50, adjudicado: 45, diferencia: -5, diferencia_pct: -10, estado: 'ADJUDICADO', proveedor: 'A' });
    expect(b).toMatchObject({ meta: 30, adjudicado: 30, diferencia: 0, estado: 'SIN_ADJUDICAR', proveedor: null });
    expect(r.totales).toEqual({ meta: 80, adjudicado: 75, diferencia: -5, diferencia_pct: -6.25 });
    expect(r).toMatchObject({ items_total: 2, items_adjudicados: 1, items_sin_adjudicar: 1, items_sin_tipo_cambio: 0 });
  });

  it('agrupa fase → subfase → ítem y suma cada nivel', () => {
    const r = armarAdjudicado([
      fila({ id_item: 1, pu_adjudicado: 6, proveedor: 'A' }),
      fila({ id_item: 2, id_subfase: 11, subfase: 'CIELO RASO', pu_adjudicado: 4, proveedor: 'B' }),
      fila({ id_item: 3, id_fase: 2, fase: 'ELÉCTRICAS', id_subfase: 20, subfase: 'TABLEROS', pu_meta: 100, cantidad: 1 }),
    ]);
    expect(r.fases.map((f) => f.fase)).toEqual(['ACABADOS', 'ELÉCTRICAS']);
    expect(r.fases[0].subfases.map((s) => [s.subfase, s.meta, s.adjudicado])).toEqual([
      ['PINTURA', 50, 60],
      ['CIELO RASO', 50, 40],
    ]);
    expect(r.fases[0]).toMatchObject({ meta: 100, adjudicado: 100, diferencia: 0 });
    expect(r.fases[1]).toMatchObject({ meta: 100, adjudicado: 100 });
    expect(r.totales.meta).toBe(200);
  });

  it('un ganador sin tipo de cambio queda marcado y vale el Meta', () => {
    const r = armarAdjudicado([fila({ pu_adjudicado: null, proveedor: 'DÓLARES SAC', sin_tipo_cambio: true })]);
    const it = r.fases[0].subfases[0].items[0];
    expect(it).toMatchObject({ estado: 'SIN_TIPO_CAMBIO', adjudicado: 50, diferencia: 0, proveedor: null });
    expect(r.items_sin_tipo_cambio).toBe(1);
  });

  it('sin ítems, todo en cero', () => {
    expect(armarAdjudicado([])).toMatchObject({ fases: [], totales: { meta: 0, adjudicado: 0, diferencia: 0, diferencia_pct: null }, items_total: 0 });
  });
});

describe('armarAdjudicadoPorPaquete (plan 13, R-11)', () => {
  const paquete = (id: number, extra: Partial<PaqueteDelAdjudicado> = {}): PaqueteDelAdjudicado => ({
    id,
    codigo: `PQ-0${id}`,
    nombre: `PAQUETE ${id}`,
    orden: id,
    modalidad: 'COTIZA',
    propuesta: false,
    ...extra,
  });
  const filas = [
    { ...fila({ id_item: 1, id_fase: 1, cantidad: 10, pu_meta: 5, pu_adjudicado: 4.5, proveedor: 'A' }), id_paquete: 1 },
    { ...fila({ id_item: 2, id_fase: 2, cantidad: 2, pu_meta: 15, pu_adjudicado: 16, proveedor: 'A' }), id_paquete: 1 },
    { ...fila({ id_item: 3, cantidad: 1, pu_meta: 100 }), id_paquete: 2 },
    { ...fila({ id_item: 4, cantidad: 1, pu_meta: 40 }), id_paquete: 3 },
    { ...fila({ id_item: 5, cantidad: 1, pu_meta: 7 }), id_paquete: null },
  ];
  const r = armarAdjudicadoPorPaquete(filas, [paquete(2, { modalidad: 'PERSONAL_PROPIO' }), paquete(1), paquete(3, { propuesta: true })]);

  it('agrupa por paquete en su orden, con proveedores y estado; lo suelto va al final', () => {
    expect(r.paquetes.map((p) => [p.paquete, p.estado, p.proveedores])).toEqual([
      ['PAQUETE 1', 'ADJUDICADO', ['A']],
      ['PAQUETE 2', 'NO_COTIZA', []],
      ['PAQUETE 3', 'POR_CONFIRMAR', []],
      ['SIN PAQUETE', 'SIN_ADJUDICAR', []],
    ]);
    expect(r.paquetes[0]).toMatchObject({ meta: 80, adjudicado: 77, diferencia: -3 });
  });

  it('lo que no se cotiza y lo no confirmado vale su Meta', () => {
    expect(r.paquetes[1].items[0]).toMatchObject({ estado: 'NO_COTIZA', adjudicado: 100, diferencia: 0 });
    expect(r.paquetes[2].items[0]).toMatchObject({ estado: 'POR_CONFIRMAR', adjudicado: 40 });
    expect(r).toMatchObject({ items_total: 5, items_adjudicados: 2, items_sin_adjudicar: 2, items_no_cotizan: 1 });
  });

  it('el total es el mismo que con el quiebre por fase (CF-09)', () => {
    expect(r.totales).toEqual(armarAdjudicado(filas).totales);
  });
});

describe('armarAdjudicado: el Meta es el total guardado del ítem', () => {
  it('manda sobre cantidad × precio, que redondea distinto', () => {
    const fila = {
      id_fase: 1, fase: 'F', id_subfase: 1, subfase: 'S', id_item: 1, codigo: 'P', descripcion: 'D', unidad: 'M2', cantidad: 27.825, pu_meta: 143.48,
      proveedor: null, pu_adjudicado: null, sin_tipo_cambio: false,
    };
    expect(armarAdjudicado([{ ...fila, total_meta: 3993.05 }]).totales).toMatchObject({ meta: 3993.05, adjudicado: 3993.05, diferencia: 0 });
    expect(armarAdjudicado([fila]).totales.meta).toBe(3992.33);
  });
});

describe('situacionAdjudicado (plan 14, RC-15)', () => {
  const p = (estado: string, extra: { modalidad?: PaqueteDelAdjudicado['modalidad']; items?: number } = {}) => ({ modalidad: 'COTIZA' as const, items: 2, estado, ...extra });

  it('es completo cuando todo paquete cotizable tiene sus órdenes y nada queda sin paquete', () => {
    expect(situacionAdjudicado([p('ADJUDICADO'), p('NO_COTIZA', { modalidad: 'PERSONAL_PROPIO' }), p('SIN_COTIZAR', { items: 0 })], 0)).toBe('COMPLETO');
  });

  it('es parcial con un paquete pendiente, con ítems sin paquete o sin nada que cotizar', () => {
    expect(situacionAdjudicado([p('ADJUDICADO'), p('POR_CONFIRMAR')], 0)).toBe('PARCIAL');
    expect(situacionAdjudicado([p('ADJUDICADO'), p('PARCIAL')], 0)).toBe('PARCIAL');
    expect(situacionAdjudicado([p('ADJUDICADO')], 1)).toBe('PARCIAL');
    expect(situacionAdjudicado([], 0)).toBe('PARCIAL');
    expect(situacionAdjudicado([p('NO_COTIZA', { modalidad: 'OTRA_AREA' })], 0)).toBe('PARCIAL');
  });
});

