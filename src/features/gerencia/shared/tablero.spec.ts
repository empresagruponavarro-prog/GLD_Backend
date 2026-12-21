import { armarTablero, enElRango, situacionDe, SIN_CLIENTE, type ObraTablero } from './tablero.js';

const obra = (id: number, extra: Partial<ObraTablero> = {}): ObraTablero => ({
  id_centro_costo: id,
  centro_costo: `OBRA ${id}`,
  principal: 'TAMBO',
  estado: 'ABIERTO',
  fecha_inicio: '2026-01-01',
  fecha_fin_real: null,
  meta: 800,
  comercial: 1000,
  costo_directo: 800,
  costo_total: 900,
  utilidad: 100,
  utilidad_pct: 10,
  ...extra,
});

const sinComercial = (id: number, extra: Partial<ObraTablero> = {}) => obra(id, { comercial: null, utilidad: null, utilidad_pct: null, ...extra });

describe('tablero de resultados', () => {
  it('la situación de cada obra: ganancia, pérdida o Comercial pendiente', () => {
    expect(situacionDe(obra(1))).toBe('GANANCIA');
    expect(situacionDe(obra(1, { utilidad: 0 }))).toBe('GANANCIA');
    expect(situacionDe(obra(1, { utilidad: -0.01 }))).toBe('PERDIDA');
    expect(situacionDe(sinComercial(1))).toBe('COMERCIAL_PENDIENTE');
  });

  it('totaliza solo las obras con Comercial en el margen y cuenta las pendientes aparte', () => {
    const t = armarTablero([obra(1), obra(2, { comercial: 500, costo_total: 550, utilidad: -50 }), sinComercial(3, { costo_total: 300 })]).totales;
    expect(t).toMatchObject({ obras: 3, con_comercial: 2, comercial_pendiente: 1, en_perdida: 1, comercial: 1500, costo_total: 1450, utilidad: 50, costo_total_general: 1750 });
    expect(t.margen_pct).toBe(3.3); // 50 / 1500
  });

  it('sin ninguna obra con Comercial no hay margen', () => {
    expect(armarTablero([sinComercial(1)]).totales).toMatchObject({ margen_pct: null, comercial: 0, utilidad: 0, comercial_pendiente: 1 });
    expect(armarTablero([]).totales).toMatchObject({ obras: 0, margen_pct: null });
  });

  it('suma en céntimos sin arrastrar errores de punto flotante', () => {
    const t = armarTablero([obra(1, { comercial: 0.1, utilidad: 0.1, costo_total: 0 }), obra(2, { comercial: 0.2, utilidad: 0.2, costo_total: 0 })]).totales;
    expect(t.comercial).toBe(0.3);
    expect(t.utilidad).toBe(0.3);
  });

  it('ordena primero las pérdidas (la mayor primero), luego las ganancias y al final las pendientes', () => {
    const obras = armarTablero([sinComercial(1), obra(2, { utilidad: 50 }), obra(3, { utilidad: -10 }), obra(4, { utilidad: -80 }), obra(5, { utilidad: 20 })]).obras;
    expect(obras.map((o) => o.id_centro_costo)).toEqual([4, 3, 5, 2, 1]);
  });

  it('agrupa por cliente y las obras sin centro de costos principal van a «SIN CLIENTE»', () => {
    const t = armarTablero([obra(1), obra(2, { principal: 'BODEGA' }), obra(3, { principal: null }), obra(4, { principal: '  ' })]);
    expect(t.clientes).toEqual(['BODEGA', SIN_CLIENTE, 'TAMBO']);
    expect(t.por_cliente.map((c) => [c.cliente, c.obras])).toEqual([
      ['BODEGA', 1],
      [SIN_CLIENTE, 2],
      ['TAMBO', 1],
    ]);
  });

  it('el filtro por cliente no distingue mayúsculas y no quita al cliente de la lista de opciones', () => {
    const t = armarTablero([obra(1), obra(2, { principal: 'BODEGA' })], { cliente: 'bodega' });
    expect(t.obras.map((o) => o.id_centro_costo)).toEqual([2]);
    expect(t.clientes).toEqual(['BODEGA', 'TAMBO']);
    expect(t.por_cliente).toHaveLength(1);
  });

  it('filtra y agrupa por tipo de obra; las obras sin tipo van a «SIN TIPO»', () => {
    const obras = [obra(1, { id_tipo_obra: 1, tipo_obra: 'OBRA' }), obra(2, { id_tipo_obra: 2, tipo_obra: 'REFORZAMIENTO' }), obra(3)];
    const todo = armarTablero(obras);
    expect(todo.tipos_obra).toEqual([{ id: 1, nombre: 'OBRA' }, { id: 2, nombre: 'REFORZAMIENTO' }]);
    expect(todo.por_tipo_obra.map((t) => [t.tipo_obra, t.obras])).toEqual([['OBRA', 1], ['REFORZAMIENTO', 1], ['SIN TIPO', 1]]);

    const filtrado = armarTablero(obras, { id_tipo_obra: 2 });
    expect(filtrado.obras.map((o) => o.id_centro_costo)).toEqual([2]);
    expect(filtrado.tipos_obra).toHaveLength(2);
  });

  it('el rango deja las obras que estuvieron en ejecución en él', () => {
    expect(enElRango({ fecha_inicio: '2026-03-01', fecha_fin_real: '2026-05-31' }, '2026-04-01', '2026-04-30')).toBe(true);
    expect(enElRango({ fecha_inicio: '2026-03-01', fecha_fin_real: '2026-03-31' }, '2026-04-01', undefined)).toBe(false);
    expect(enElRango({ fecha_inicio: '2026-05-01', fecha_fin_real: null }, undefined, '2026-04-30')).toBe(false);
    expect(enElRango({ fecha_inicio: '2026-01-01', fecha_fin_real: null }, '2026-04-01', '2026-04-30')).toBe(true); // sigue abierta
    expect(enElRango({ fecha_inicio: null, fecha_fin_real: null }, '2026-04-01', '2026-04-30')).toBe(true);
  });
});
