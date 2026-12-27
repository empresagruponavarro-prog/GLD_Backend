import { planificarHoja, type CambioHoja, type ItemHoja } from './plan-hoja.js';

const item = (extra: Partial<ItemHoja> = {}): ItemHoja => ({
  id: 1,
  id_subfase: 10,
  id_paquete: 100,
  Cantidad: 10,
  CostoUnitario: 20,
  PrecioVenta: 30,
  CostoUnitarioMeta: null,
  CostoUnitarioBaseMod: null,
  Acotacion: null,
  Subtitulo: null,
  tiene_metrado: false,
  descripcion: 'PARTIDA',
  ...extra,
});
const planificar = (items: ItemHoja[], cambios: CambioHoja[]) => planificarHoja(new Map(items.map((i) => [i.id, i])), cambios);

describe('planificarHoja', () => {
  it('arma la fila completa con sus totales y dice qué subfase y qué paquete recalcular', () => {
    const p = planificar([item()], [{ id: 1, antes: { Cantidad: 10, CostoUnitario: 20 }, Cantidad: 10.62, CostoUnitario: 18 }]);
    expect(p.filas).toEqual([
      { id: 1, Cantidad: 10.62, CostoUnitario: 18, CostoUnitarioMeta: null, CostoUnitarioBaseMod: null, Acotacion: null, Subtitulo: null, CostoTotal: 191.16, VentaTotal: 318.6 },
    ]);
    expect([p.subfases, p.paquetes]).toEqual([[10], [100]]);
  });

  it('cambiar solo la cantidad no reparte cotizaciones; una acotación no mueve ninguna suma', () => {
    const cantidad = planificar([item()], [{ id: 1, antes: { Cantidad: 10 }, Cantidad: 11 }]);
    expect([cantidad.subfases, cantidad.paquetes]).toEqual([[10], []]);
    const nota = planificar([item()], [{ id: 1, antes: { Acotacion: null }, Acotacion: ' SOLO RETIRO ' }]);
    expect(nota.filas[0].Acotacion).toBe('SOLO RETIRO');
    expect([nota.subfases, nota.paquetes]).toEqual([[], []]);
  });

  it('un ítem con precio Meta propio no cambia su Meta al cambiar el Base', () => {
    const p = planificar([item({ CostoUnitarioMeta: 15 })], [{ id: 1, antes: { CostoUnitario: 20 }, CostoUnitario: 25 }]);
    expect([p.subfases, p.paquetes]).toEqual([[10], []]);
  });

  it('un precio Meta reparte su paquete y no toca el Base; quitarlo vuelve al Base', () => {
    const p = planificar([item()], [{ id: 1, antes: { CostoUnitarioMeta: null }, CostoUnitarioMeta: 18 }]);
    expect([p.subfases, p.paquetes, p.filas[0].CostoUnitarioMeta]).toEqual([[], [100], 18]);
    const q = planificar([item({ CostoUnitarioMeta: 18 })], [{ id: 1, antes: { CostoUnitarioMeta: 18 }, CostoUnitarioMeta: null }]);
    expect([q.filas[0].CostoUnitarioMeta, q.paquetes]).toEqual([null, [100]]);
  });

  it('un P.U. Base modificado sin precio Meta escrito es el punto de partida del Meta', () => {
    const p = planificar([item()], [{ id: 1, antes: { CostoUnitarioBaseMod: null }, CostoUnitarioBaseMod: 16 }]);
    expect(p.filas[0]).toMatchObject({ CostoUnitario: 20, CostoUnitarioBaseMod: 16, CostoUnitarioMeta: 16 });
    const conMeta = planificar([item({ CostoUnitarioMeta: 12 })], [{ id: 1, antes: { CostoUnitarioBaseMod: null }, CostoUnitarioBaseMod: 16 }]);
    expect(conMeta.filas[0].CostoUnitarioMeta).toBe(12);
  });

  it('lo que otra persona cambió es un conflicto con los tres valores, y ese ítem no se escribe', () => {
    const p = planificar([item({ Cantidad: 15 })], [{ id: 1, antes: { Cantidad: 10, Acotacion: null }, Cantidad: 12, Acotacion: 'X' }]);
    expect(p.filas).toEqual([]);
    expect(p.conflictos).toEqual([{ id: 1, descripcion: 'PARTIDA', eliminado: false, campos: [{ campo: 'Cantidad', antes: 10, actual: 15, nuevo: 12 }] }]);
  });

  it('no choca si otra persona cambió otra celda, si escribió lo mismo o si se reintenta el guardado', () => {
    expect(planificar([item({ CostoUnitario: 99 })], [{ id: 1, antes: { Cantidad: 10 }, Cantidad: 12 }]).filas[0]).toMatchObject({ Cantidad: 12, CostoUnitario: 99 });
    const reintento = planificar([item({ Cantidad: 12 })], [{ id: 1, antes: { Cantidad: 10 }, Cantidad: 12 }]);
    expect([reintento.filas, reintento.conflictos]).toEqual([[], []]);
  });

  it('compara a 2 decimales y trata el texto vacío como vacío', () => {
    const p = planificar([item({ Cantidad: 10.004 })], [{ id: 1, antes: { Cantidad: 10, Acotacion: '' }, Cantidad: 11, Acotacion: '  ' }]);
    expect(p.conflictos).toEqual([]);
    expect(p.filas[0]).toMatchObject({ Cantidad: 11, Acotacion: null });
  });

  it('un ítem que ya no existe es un conflicto', () => {
    expect(planificar([], [{ id: 7, antes: { Cantidad: 1 }, Cantidad: 2 }]).conflictos).toEqual([{ id: 7, descripcion: null, eliminado: true, campos: [] }]);
  });

  it('la cantidad de un ítem con metrado no se escribe, pero sí su precio y su acotación', () => {
    const conHoja = item({ tiene_metrado: true });
    expect(planificar([conHoja], [{ id: 1, antes: { Cantidad: 10 }, Cantidad: 5 }])).toMatchObject({ filas: [], conMetrado: [{ id: 1, descripcion: 'PARTIDA' }] });
    expect(planificar([conHoja], [{ id: 1, antes: { Cantidad: 10, CostoUnitario: 20 }, Cantidad: 10, CostoUnitario: 21 }]).filas).toHaveLength(1);
  });

  it('exige el valor anterior de cada celda enviada', () => {
    expect(planificar([item()], [{ id: 1, antes: {}, Cantidad: 5 }]).sinAntes).toEqual([{ id: 1, campo: 'Cantidad' }]);
  });
});
