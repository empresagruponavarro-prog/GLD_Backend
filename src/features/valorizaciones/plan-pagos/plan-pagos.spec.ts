import type { AlmacenSql } from '../../almacen/shared/almacen-sql.js';
import { PlanPagosController } from './plan-pagos.controller.js';
import type { SimularPlanPagosDto } from './plan-pagos.dto.js';
import { PlanPagosHandler } from './plan-pagos.handler.js';

/** Sin proveedor y en soles la vista previa no consulta la base de datos. */
const controller = new PlanPagosController(new PlanPagosHandler({} as AlmacenSql));

const oferta: SimularPlanPagosDto = {
  total: '12000.00',
  adelanto_porcentaje: '15',
  garantia_porcentaje: '10',
  numero_valorizaciones: 3,
  meses_garantia: 3,
};
const suma = (valores: string[]) => Math.round(valores.reduce((a, v) => a + Number(v), 0) * 100) / 100;

describe('Vista previa del plan de pagos (plan 15, RN-04)', () => {
  it('reparte el total con IGV en adelanto y valorizaciones y devuelve la garantía (el ejemplo de la OS-000014)', async () => {
    const r = await controller.simular(oferta);

    expect(r).toMatchObject({ total_sin_igv: '12000.00', igv: '2160.00', total: '14160.00' });
    expect(r.cuotas.map((c) => c.tipo)).toEqual(['ADELANTO', 'VALORIZACION', 'VALORIZACION', 'VALORIZACION']);
    expect(r.cuotas[0]).toMatchObject({ facturable: '2124.00', neto: '1911.60' });
    expect(r.cuotas[1]).toMatchObject({ valorizado: '4720.00', amortizacion: '708.00', facturable: '4012.00', garantia: '472.00', neto: '3138.80' });
    expect(r.devolucion_garantia).toEqual({ monto: '1416.00', meses: 3 });
  });

  it('con otras condiciones cambia el número de cuotas y los totales siguen cuadrando', async () => {
    const r = await controller.simular({ ...oferta, adelanto_porcentaje: '30', garantia_porcentaje: '5', numero_valorizaciones: 4, meses_garantia: 6 });

    expect(r.cuotas).toHaveLength(5);
    expect(suma(r.cuotas.map((c) => c.valorizado))).toBe(14160);
    expect(suma(r.cuotas.map((c) => c.facturable))).toBe(14160);
    expect(suma(r.cuotas.map((c) => c.garantia))).toBe(708);
    expect(r.devolucion_garantia).toEqual({ monto: '708.00', meses: 6 });
  });

  it('sin adelanto no hay cuota de adelanto, y un total con IGV incluido no lo suma dos veces', async () => {
    const r = await controller.simular({ ...oferta, total: '14160.00', incluye_igv: true, adelanto_porcentaje: '0' });

    expect(r.total).toBe('14160.00');
    expect(r.cuotas.map((c) => c.tipo)).toEqual(['VALORIZACION', 'VALORIZACION', 'VALORIZACION']);
  });

  it('un total en 0 se rechaza', async () => {
    await expect(controller.simular({ ...oferta, total: '0' })).rejects.toThrow(/mayor a 0/);
  });
});
