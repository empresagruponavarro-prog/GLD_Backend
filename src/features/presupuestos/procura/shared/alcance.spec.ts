import { estaDesactualizada, perdioLineas, type ItemAlcance, type LineaAlcance } from './alcance.js';

const items: ItemAlcance[] = [
  { id: 1, cantidad: 10 },
  { id: 2, cantidad: 5.5 },
  { id: 3, cantidad: 0 },
];
const lineas: LineaAlcance[] = [
  { id_ppto_item: 1, cotiza: true, cantidad: 10 },
  { id_ppto_item: 2, cotiza: true, cantidad: 5.5 },
  { id_ppto_item: 3, cotiza: false, cantidad: 0 },
];

describe('estaDesactualizada (D-6)', () => {
  it('al día cuando las líneas cotizan exactamente los ítems con cantidad', () => {
    expect(estaDesactualizada(items, lineas)).toBe(false);
    expect(estaDesactualizada(items, lineas.slice(0, 2))).toBe(false);
  });

  it('tolera una diferencia menor a medio céntimo de cantidad', () => {
    expect(estaDesactualizada([{ id: 1, cantidad: 10.004 }, items[1]], lineas)).toBe(false);
  });

  it.each<[string, ItemAlcance[]]>([
    ['entra un ítem', [...items, { id: 4, cantidad: 1 }]],
    ['sale un ítem', [items[0]]],
    ['cambia una cantidad', [{ id: 1, cantidad: 11 }, items[1]]],
    ['un ítem sin cantidad pasa a tenerla', [items[0], items[1], { id: 3, cantidad: 2 }]],
    ['un ítem cotizado queda en cero', [items[0], { id: 2, cantidad: 0 }]],
    ['se reemplaza un ítem por otro', [items[0], { id: 9, cantidad: 5.5 }]],
  ])('desactualizada cuando %s', (_caso, actuales) => {
    expect(estaDesactualizada(actuales, lineas)).toBe(true);
  });

  it('una línea que dejó de ofrecerse no cubre su ítem', () => {
    expect(estaDesactualizada(items, [lineas[0], { ...lineas[1], cotiza: false }])).toBe(true);
  });
});

describe('perdioLineas (RN-23: sale un ítem)', () => {
  // 100,00 repartido en 3 partes con precio unitario de 8 decimales.
  const completas = [
    { cantidad: 3, precioUnitario: 11.11111111 },
    { cantidad: 7, precioUnitario: 4.76190429 },
    { cantidad: 0, precioUnitario: 0 },
    { cantidad: 26.45, precioUnitario: 1.26023403 },
  ];

  it('las líneas que suman el total no perdieron nada, con la holgura del redondeo', () => {
    const total = completas.reduce((s, l) => s + l.cantidad * l.precioUnitario, 0);
    expect(perdioLineas(Math.round(total * 100) / 100, completas)).toBe(false);
  });

  it('al borrarse una línea el total ya no cuadra', () => {
    expect(perdioLineas(100, completas.slice(1))).toBe(true);
    expect(perdioLineas(100, [])).toBe(true);
  });

  it('una cotización sin total no se juzga', () => {
    expect(perdioLineas(null, [])).toBe(false);
  });
});
