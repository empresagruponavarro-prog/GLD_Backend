import { liquidar } from './liquidacion.js';

/** PPTO-2026-351: Meta 16 343,47 (el Base es 16 535,37). */
const TAMBO = { costoDirecto: 16343.47, gastosGenerales: 3000, utilidad: 1000, viaticos: 1000 };

describe('liquidar (plan 14, RC-01 a RC-04)', () => {
  it('suma los montos al costo directo del Meta y aplica el 18 % (CF-01)', () => {
    expect(liquidar(TAMBO)).toEqual({ gastosGenerales: 3000, utilidad: 1000, subTotal: 21343.47, igv: 3841.82, total: 25185.29 });
  });

  it('la caja chica es una línea más y el descuento resta', () => {
    expect(liquidar({ ...TAMBO, cajaChica: 500 })).toMatchObject({ subTotal: 21843.47, igv: 3931.82, total: 25775.29 });
    expect(liquidar({ ...TAMBO, cajaChica: 500, descuento: 843.47 })).toMatchObject({ subTotal: 21000, igv: 3780, total: 24780 });
  });

  it('«sin IGV»: el total es el subtotal', () => {
    expect(liquidar({ ...TAMBO, incluyeIgv: false })).toMatchObject({ subTotal: 21343.47, igv: 0, total: 21343.47 });
  });

  it('todo puede quedar en cero', () => {
    expect(liquidar({ costoDirecto: 1000 })).toEqual({ gastosGenerales: 0, utilidad: 0, subTotal: 1000, igv: 180, total: 1180 });
    expect(liquidar({ costoDirecto: 0 })).toEqual({ gastosGenerales: 0, utilidad: 0, subTotal: 0, igv: 0, total: 0 });
  });

  it('con porcentaje, manda el porcentaje sobre el costo directo', () => {
    const r = liquidar({ costoDirecto: 16343.47, utilidadPorcentaje: 5, utilidad: 999, ggPorcentaje: 10 });
    expect(r).toMatchObject({ utilidad: 817.17, gastosGenerales: 1634.35, subTotal: 18794.99 });
  });

  it('sin porcentaje, vale el monto', () => {
    expect(liquidar({ costoDirecto: 2000, utilidadPorcentaje: 0, utilidad: 150 })).toMatchObject({ utilidad: 150, subTotal: 2150 });
  });

  it('el subtotal no baja de cero', () => {
    expect(liquidar({ costoDirecto: 100, descuento: 500 })).toMatchObject({ subTotal: 0, igv: 0, total: 0 });
  });
});
