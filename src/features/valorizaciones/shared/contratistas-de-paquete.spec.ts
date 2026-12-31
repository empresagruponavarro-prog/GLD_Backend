import { contratistasDeOrdenes, type OrdenAdjudicada } from './contratistas-de-paquete.js';

const orden = (p: Partial<OrdenAdjudicada> = {}): OrdenAdjudicada => ({
  id_paquete: 1, id_proveedor: 5, nombre: 'CONTRATISTA A', numero: 'OS-000001', clase: 'ORDEN_SERVICIO', id_contrato: 9, ...p,
});

describe('contratistas de un paquete', () => {
  it('sin órdenes no hay contratista', () => expect(contratistasDeOrdenes([])).toEqual([]));

  it('un proveedor con orden de servicio y de compra sale una vez, con su contrato', () => {
    const lista = contratistasDeOrdenes([orden({ clase: 'ORDEN_COMPRA', numero: 'OC-000002', id_contrato: null }), orden()]);
    expect(lista).toHaveLength(1);
    expect(lista[0]).toMatchObject({ id_contrato: 9, numero_orden: 'OS-000001', deducible: true, motivo: null });
  });

  it('dos contratistas distintos, o dos contratos del mismo, se listan para elegir', () => {
    expect(contratistasDeOrdenes([orden(), orden({ id_proveedor: 6, nombre: 'B', id_contrato: 10 })])).toHaveLength(2);
    expect(contratistasDeOrdenes([orden(), orden({ id_contrato: 11 })])).toHaveLength(2);
  });

  it('sin contrato se ve, con el motivo, pero no se le puede descontar', () => {
    const [servicio] = contratistasDeOrdenes([orden({ id_contrato: null })]);
    expect(servicio.deducible).toBe(false);
    expect(servicio.motivo).toMatch(/no tiene contrato/);
    expect(contratistasDeOrdenes([orden({ clase: 'ORDEN_COMPRA', id_contrato: null })])[0].motivo).toMatch(/orden es de compra/);
  });
});
