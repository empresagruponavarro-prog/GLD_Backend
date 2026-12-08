import { planReversion, type DocumentoReversion, type EntradaReversion, type FurReversion } from './plan-reversion.js';

const orden = (numero: string, impedimentos: string[] = []): DocumentoReversion => ({
  id: Number(numero.slice(-2)),
  numero,
  clase: 'ORDEN_SERVICIO',
  proveedor: 'PROVEEDOR A',
  monto: 118,
  simbolo: 'S/',
  impedimentos,
});

const fur = (id: number, documentos: DocumentoReversion[], mezcla = false): FurReversion => ({ id, numero: `FUR-0000${id}`, estado: 'APROBADO', mezcla, documentos });

const entrada = (cambios: Partial<EntradaReversion> = {}): EntradaReversion => ({
  paquete: { id: 4, codigo: 'PQ-04', nombre: 'DRYWALL' },
  furs: [],
  cotizaciones: [],
  ordenesAnteriores: [],
  adjudicado: 0,
  confirmado: false,
  conGanador: false,
  ...cambios,
});

const cotizacion = { numero: 'COT-2026-000001', proveedor: 'PROVEEDOR A', total: 100, simbolo: 'S/' };

describe('planReversion (plan 16)', () => {
  it('un paquete confirmado y sin movimiento anula sus órdenes y su FUR y borra sus cotizaciones', () => {
    const plan = planReversion(
      entrada({ furs: [fur(1, [orden('OS-000026'), orden('OC-000027')])], cotizaciones: [cotizacion], adjudicado: 100, confirmado: true, conGanador: true }),
    );
    expect(plan.bloqueos).toEqual([]);
    expect(plan.documentos.map((d) => d.numero)).toEqual(['OS-000026', 'OC-000027']);
    expect(plan.furs).toEqual([{ id: 1, numero: 'FUR-00001', estado: 'APROBADO' }]);
    expect(plan).toMatchObject({ hayAlgo: true, adjudicado: 100, cotizaciones: [cotizacion] });
  });

  it('dice qué hay que deshacer antes, orden por orden', () => {
    const plan = planReversion(
      entrada({ furs: [fur(1, [orden('OS-000026', ['tiene pagos programados; cancélelos primero']), orden('OC-000027', ['tiene recepciones de almacén vigentes; anúlelas primero'])])] }),
    );
    expect(plan.bloqueos).toEqual([
      'OS-000026: tiene pagos programados; cancélelos primero',
      'OC-000027: tiene recepciones de almacén vigentes; anúlelas primero',
    ]);
  });

  it('solo cotizaciones (sin ganador confirmado) también se puede limpiar; sin nada no hay qué revertir', () => {
    expect(planReversion(entrada({ cotizaciones: [cotizacion] }))).toMatchObject({ hayAlgo: true, documentos: [], furs: [], bloqueos: [] });
    expect(planReversion(entrada()).hayAlgo).toBe(false);
  });

  it('una orden de una versión anterior impide revertir lo propio, pero sola no es algo que revertir', () => {
    expect(planReversion(entrada({ ordenesAnteriores: ['OS-000010'] })).hayAlgo).toBe(false);
    const plan = planReversion(entrada({ ordenesAnteriores: ['OS-000010'], cotizaciones: [cotizacion] }));
    expect(plan.hayAlgo).toBe(true);
    expect(plan.bloqueos[0]).toMatch(/^OS-000010: es de una versión anterior/);
  });

  it('un FUR que mezcla ítems de otros paquetes no se anula: bloquea si tiene órdenes y se ignora si no', () => {
    const conOrden = planReversion(entrada({ furs: [fur(2, [orden('OS-000030')], true)] }));
    expect(conOrden.furs).toEqual([]);
    expect(conOrden.documentos).toEqual([]);
    expect(conOrden.bloqueos[0]).toMatch(/FUR-00002: incluye ítems de otros paquetes.*OS-000030/);
    expect(planReversion(entrada({ furs: [fur(2, [], true)] }))).toMatchObject({ hayAlgo: false, furs: [], bloqueos: [] });
  });
});
