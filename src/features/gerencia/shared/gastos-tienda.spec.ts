import { armarGastosTienda, type OrdenCompartida, type Tienda } from './gastos-tienda.js';

const tiendas: Tienda[] = [
  { id_centro_costo: 1, nombre: 'MOCHE' },
  { id_centro_costo: 2, nombre: 'NUEVO CHIMBOTE' },
  { id_centro_costo: 3, nombre: 'PACASMAYO' },
];

const orden = (id: number, partes: Array<[number, number]>, extra: Partial<OrdenCompartida> = {}): OrdenCompartida => ({
  id_documento: id,
  numero: `OS-00000${id}`,
  fecha: '2026-11-10',
  proveedor: 'TRANSPORTES SAC',
  clase: 'ORDEN_SERVICIO',
  concepto: 'FLETE',
  monto: partes.reduce((a, [, m]) => a + m, 0),
  partes: partes.map(([id_centro_costo, monto]) => ({ id_centro_costo, monto })),
  ...extra,
});

describe('gastos por tienda (RAD 415)', () => {
  it('cada tienda recibe su parte de lo compartido y se suma a lo propio', () => {
    const r = armarGastosTienda(
      tiendas,
      [
        orden(1, [[1, 100], [2, 50], [3, 50]]),
        orden(2, [[1, 30.5], [3, 69.5]]),
      ],
      new Map([[1, 1000], [2, 200]]),
    );
    expect(r.compartidas.map((f) => f.partes)).toEqual([
      [100, 50, 50],
      [30.5, 0, 69.5],
    ]);
    expect(r.totales).toEqual([
      { id_centro_costo: 1, nombre: 'MOCHE', propio: 1000, compartido: 130.5, total: 1130.5 },
      { id_centro_costo: 2, nombre: 'NUEVO CHIMBOTE', propio: 200, compartido: 50, total: 250 },
      { id_centro_costo: 3, nombre: 'PACASMAYO', propio: 0, compartido: 119.5, total: 119.5 },
    ]);
    expect(r.total_compartido).toBe(300);
    expect(r.total_general).toBe(1500);
  });

  it('una orden que no toca ninguna de las tiendas pedidas no entra', () => {
    const r = armarGastosTienda(tiendas, [orden(1, [[99, 100]])], new Map());
    expect(r.compartidas).toEqual([]);
    expect(r.total_compartido).toBe(0);
  });

  it('lo repartido a obras que no se pidieron se informa aparte y no suma a ninguna tienda', () => {
    const r = armarGastosTienda(tiendas, [orden(1, [[1, 60], [99, 40]])], new Map());
    expect(r.compartidas[0]).toMatchObject({ monto: 100, partes: [60, 0, 0], otras: 40 });
    expect(r.totales[0]).toMatchObject({ compartido: 60, total: 60 });
  });

  it('ordena por fecha y número y suma en céntimos', () => {
    const r = armarGastosTienda(
      tiendas,
      [orden(2, [[1, 0.1]], { fecha: '2026-11-12' }), orden(1, [[1, 0.2]], { fecha: '2026-11-10' })],
      new Map(),
    );
    expect(r.compartidas.map((f) => f.id_documento)).toEqual([1, 2]);
    expect(r.totales[0].compartido).toBe(0.3);
  });

  it('sin tiendas o sin gastos devuelve el cuadro vacío', () => {
    expect(armarGastosTienda([], [], new Map())).toMatchObject({ totales: [], compartidas: [], total_general: 0 });
    expect(armarGastosTienda(tiendas, [], new Map()).totales.every((t) => t.total === 0)).toBe(true);
  });
});
