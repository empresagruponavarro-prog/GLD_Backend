import { calcularResultadoOperativo, semaforoDe, type DescuentoEntrada, type OrdenEntrada, type PaqueteEntrada } from './resultado-operativo.js';

const U = { ahorroPct: 3, enMetaPct: 0 };
const pq = (id: number, nombre: string, meta: number, extra: Partial<PaqueteEntrada> = {}): PaqueteEntrada => ({
  id,
  codigo: `P${id}`,
  nombre,
  orden: id,
  idCategoria: id * 10,
  modalidad: 'COTIZA',
  adicional: false,
  meta,
  ...extra,
});
const ord = (idPaquete: number, monto: number, extra: Partial<OrdenEntrada> = {}): OrdenEntrada => ({ idPaquete, base: true, monto, proveedor: null, avance: null, ...extra });
const fila = (r: ReturnType<typeof calcularResultadoOperativo>, id: number) => r.filas.find((f) => f.id_paquete === id)!;

describe('semaforoDe', () => {
  it('ahorro desde 3 %, en meta de 0 a 3 %, sobrecosto bajo 0', () => {
    expect(semaforoDe(300, 10000, U)).toBe('AHORRO');
    expect(semaforoDe(299, 10000, U)).toBe('EN_META');
    expect(semaforoDe(0, 10000, U)).toBe('EN_META');
    expect(semaforoDe(-1, 10000, U)).toBe('SOBRECOSTO');
  });
  it('respeta los umbrales configurados y un Meta en 0 usa el signo', () => {
    expect(semaforoDe(500, 10000, { ahorroPct: 5, enMetaPct: 1 })).toBe('AHORRO');
    expect(semaforoDe(50, 10000, { ahorroPct: 5, enMetaPct: 1 })).toBe('SOBRECOSTO');
    expect(semaforoDe(10, 0, U)).toBe('AHORRO');
    expect(semaforoDe(-10, 0, U)).toBe('SOBRECOSTO');
    expect(semaforoDe(0, 0, U)).toBe('EN_META');
  });
});

describe('calcularResultadoOperativo', () => {
  it('un gasto de caja chica suma a los adicionales, pero no da por adjudicado un paquete sin órdenes (plan 23)', () => {
    const caja = (idPaquete: number, monto: number) => ord(idPaquete, monto, { base: false, gastoCaja: true });
    const r = calcularResultadoOperativo([pq(1, 'ELECTRICAS', 10000), pq(2, 'PINTURA', 5000)], [ord(1, 9000), caja(1, 100), caja(2, 50)], [], U);
    expect(fila(r, 1)).toMatchObject({ adjudicado_base: 9000, adicionales: 100, margen_considerado: 900 });
    expect(fila(r, 2)).toMatchObject({ adicionales: 50, margen_considerado: null, semaforo: 'SIN_ADJUDICAR' });
    expect(r.totales).toMatchObject({ meta_sin_adjudicar: 5000, margen_considerado: 900 });
  });

  it('margen base y considerado de un paquete adjudicado con ahorro', () => {
    const r = calcularResultadoOperativo([pq(1, 'ELECTRICAS', 10000)], [ord(1, 9000, { proveedor: 'ELECTRO SAC' })], [], U);
    expect(fila(r, 1)).toMatchObject({
      meta: 10000,
      adjudicado_base: 9000,
      adicionales: 0,
      margen_base: 1000,
      margen_base_pct: 10,
      margen_considerado: 1000,
      semaforo: 'AHORRO',
      contratistas: ['ELECTRO SAC'],
    });
  });

  it('un adicional (orden que no nació de la adjudicación) baja el margen considerado, no el base', () => {
    const r = calcularResultadoOperativo([pq(1, 'ELECTRICAS', 10000)], [ord(1, 9500), ord(1, 700, { base: false })], [], U);
    expect(fila(r, 1)).toMatchObject({ adjudicado_base: 9500, adicionales: 700, adjudicado_total: 10200, margen_base: 500, margen_considerado: -200, semaforo: 'SOBRECOSTO' });
  });

  it('el adicional aprobado por el cliente suma al Meta considerado (paquete de la misma categoría)', () => {
    const paquetes = [pq(1, 'ELECTRICAS', 10000, { idCategoria: 5 }), pq(9, 'ELECTRICAS ADICIONAL', 2000, { adicional: true, idCategoria: 5 })];
    // El costo del adicional del cliente (1,800) es de una orden del paquete adicional.
    const r = calcularResultadoOperativo(paquetes, [ord(1, 9800), ord(9, 1800)], [], U);
    expect(r.filas).toHaveLength(1);
    expect(fila(r, 1)).toMatchObject({ meta: 10000, adicional_cliente: 2000, adjudicado_base: 9800, adicionales: 1800, margen_base: 200 });
    // (10,000 + 2,000) − (9,800 + 1,800) = 400 → 4 % del Meta
    expect(fila(r, 1)).toMatchObject({ margen_considerado: 400, margen_considerado_pct: 4, semaforo: 'AHORRO' });
  });

  it('un paquete adicional sin paquete del principal de su categoría tiene fila propia', () => {
    const r = calcularResultadoOperativo([pq(1, 'A', 1000, { idCategoria: 1 }), pq(9, 'EXTRA', 500, { adicional: true, idCategoria: 99 })], [ord(9, 450)], [], U);
    expect(r.filas.map((f) => f.id_paquete)).toEqual([1, 9]);
    expect(fila(r, 9)).toMatchObject({ solo_adicional: true, meta: 0, adicional_cliente: 500, adicionales: 450, margen_considerado: 50 });
  });

  it('sin orden de adjudicación ni descuentos el paquete queda «sin adjudicar» y no entra en los márgenes', () => {
    const r = calcularResultadoOperativo([pq(1, 'A', 5000), pq(2, 'B', 3000)], [ord(1, 4000)], [], U);
    expect(fila(r, 2)).toMatchObject({ semaforo: 'SIN_ADJUDICAR', margen_base: null, margen_considerado: null, adjudicado_total: 0 });
    expect(r.totales).toMatchObject({ meta: 8000, meta_sin_adjudicar: 3000, margen_considerado: 1000, adjudicado_total: 4000 });
  });

  it('un paquete sin adjudicar con descuentos a contratistas queda «descontado»', () => {
    const d: DescuentoEntrada[] = [{ idPaquete: 2, monto: 250 }];
    const r = calcularResultadoOperativo([pq(2, 'B', 3000)], [], d, U);
    expect(fila(r, 2)).toMatchObject({ semaforo: 'DESCONTADO', descontado: 250 });
  });

  it('el avance es el promedio ponderado por monto de las órdenes con valorización', () => {
    const r = calcularResultadoOperativo([pq(1, 'A', 5000)], [ord(1, 3000, { avance: 50 }), ord(1, 1000, { avance: 100 }), ord(1, 500)], [], U);
    expect(fila(r, 1).avance).toBe(62.5);
  });

  it('suma en céntimos y cuadra los totales', () => {
    const r = calcularResultadoOperativo([pq(1, 'A', 100.1), pq(2, 'B', 200.2)], [ord(1, 0.1), ord(1, 0.2), ord(2, 100.15)], [], U);
    expect(fila(r, 1).adjudicado_base).toBe(0.3);
    expect(r.totales.adjudicado_base).toBe(100.45);
    expect(r.totales.margen_base).toBe(Math.round((100.1 + 200.2 - 100.45) * 100) / 100);
  });

  it('obra sin paquetes: nada que mostrar y semáforo «sin adjudicar»', () => {
    const r = calcularResultadoOperativo([], [], [], U);
    expect(r.filas).toEqual([]);
    expect(r.totales.semaforo).toBe('SIN_ADJUDICAR');
    expect(r.totales.margen_considerado_pct).toBeNull();
  });
});
