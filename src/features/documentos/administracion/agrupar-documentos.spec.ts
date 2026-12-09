import { agruparDocumentos, type DocumentoAgrupable } from './agrupar-documentos.js';

const doc = (extra: Partial<DocumentoAgrupable> = {}): DocumentoAgrupable => ({
  estado: 'REGISTRADO',
  id_centro_costo: 1,
  centro_costo: 'OBRA A',
  id_ppto_paquete: 10,
  paquete_codigo: 'PQ-01',
  paquete_nombre: 'CIVIL',
  paquete_presupuesto: 'PPTO-1',
  moneda_id: 'PEN',
  moneda_simbolo: 'S/',
  total: '118.00',
  neto_proveedor: '106.20',
  saldo_por_pagar_proveedor: '50.10',
  ...extra,
});

describe('Documentos de origen agrupados (plan 15, RN-22)', () => {
  it('suma por centro de costo y paquete sin arrastrar decimales', () => {
    const [g] = agruparDocumentos([doc({ total: '0.10' }), doc({ total: '0.20' })]);
    expect(g).toMatchObject({ cantidad: 2, anulados: 0, total: '0.30', neto: '212.40', saldo: '100.20' });
  });

  it('los anulados se cuentan pero no suman', () => {
    const [g] = agruparDocumentos([doc(), doc({ estado: 'ANULADO' })]);
    expect(g).toMatchObject({ cantidad: 2, anulados: 1, total: '118.00', saldo: '50.10' });
  });

  it('no mezcla monedas y reconoce los soles aunque el dato histórico cambie', () => {
    const grupos = agruparDocumentos([
      doc({ moneda_id: 'USD', moneda_simbolo: '$', total: '10' }),
      doc({ moneda_id: '1', moneda_simbolo: 'S/.' }),
      doc(),
    ]);
    expect(grupos.map((g) => [g.moneda_simbolo, g.cantidad, g.total])).toEqual([
      ['S/', 2, '236.00'],
      ['$', 1, '10.00'],
    ]);
  });

  it('ordena por obra y paquete, con «sin paquete» y «sin centro de costos» al final', () => {
    const grupos = agruparDocumentos([
      doc({ id_centro_costo: null, centro_costo: null, id_ppto_paquete: null, paquete_codigo: null }),
      doc({ id_centro_costo: 2, centro_costo: 'OBRA B' }),
      doc({ id_ppto_paquete: null, paquete_codigo: null }),
      doc({ id_ppto_paquete: 11, paquete_codigo: 'PQ-02' }),
      doc(),
    ]);
    expect(grupos.map((g) => [g.centro_costo, g.paquete_codigo])).toEqual([
      ['OBRA A', 'PQ-01'],
      ['OBRA A', 'PQ-02'],
      ['OBRA A', null],
      ['OBRA B', 'PQ-01'],
      [null, null],
    ]);
  });
});
