import { ACUMULADO_VACIO, acumular, calcularAdelanto, calcularCuota, redondear2, type CuotaCalculada, type MontosDocumento } from './cuota.js';
import { armarCuentaCorriente, type Movimiento } from './cuenta-corriente.js';
import { resumenMontos, type CuotaResumen, type EntradaResumen, type PagoResumen } from './resumen-montos.js';

// Orden de S/ 11 800 con IGV, detracción 12 %, adelanto 30 %, garantía 10 % y 3 valorizaciones.
const DOC: MontosDocumento = { total: 11800, renta4ta: 0, detraccion: 1416, detraccionSoles: 1416, retencionIgv: 0 };
const CONDICIONES = { adelantoPct: 30, garantiaPct: 10, numeroValorizaciones: 3 };

const fila = (id: number, c: CuotaCalculada, materiales = 0): CuotaResumen => ({
  id,
  tipo: c.tipo,
  numero: c.numero,
  numeroDocumento: `VAL-${id}`,
  fecha: '2026-12-01',
  valorizado: c.valorizado,
  amortizacion: c.amortizacion,
  facturable: c.facturable,
  renta4ta: c.renta4ta,
  detraccion: c.detraccion,
  detraccionSoles: c.detraccionSoles,
  retencionIgv: c.retencionIgv,
  garantia: c.garantia,
  descuentos: c.descuentos,
  materiales,
  reajuste: c.reajuste,
  neto: c.neto,
});

/** Adelanto y dos valorizaciones; la segunda descuenta S/ 300 de PECOSA y S/ 100 de una penalidad. */
function cuotas(): CuotaResumen[] {
  const adelanto = calcularAdelanto(DOC, CONDICIONES);
  let acumulado = acumular(ACUMULADO_VACIO, adelanto);
  const v1 = calcularCuota(DOC, CONDICIONES, acumulado, { numero: 1, valorizado: 4000, esUltima: false });
  acumulado = acumular(acumulado, v1);
  const v2 = calcularCuota(DOC, CONDICIONES, acumulado, { numero: 2, valorizado: 3000, esUltima: false, descuentos: 400, reajuste: 50 });
  return [fila(1, adelanto), fila(2, v1), fila(3, v2, 300)];
}

const entrada = (extra: Partial<EntradaResumen> = {}): EntradaResumen => ({
  total: DOC.total,
  detraccionOrden: { monto: DOC.detraccion, soles: DOC.detraccionSoles },
  cuotas: cuotas(),
  pagos: [],
  ...extra,
});

/** El saldo que da la cuenta corriente del detalle del contrato con las mismas cuotas y pagos. */
function saldoCuenta(filas: readonly CuotaResumen[], pagos: readonly PagoResumen[]): number {
  const movimientos: Movimiento[] = [
    ...filas.map((c): Movimiento => ({ fecha: '2026-12-01', tipo: 'CUOTA', descripcion: `${c.id}`, devengado: c.neto })),
    ...pagos.filter((p) => p.concepto === 'PROVEEDOR').map((p): Movimiento => ({ fecha: '2026-12-05', tipo: 'PAGO', descripcion: 'P', pagado: p.monto })),
  ];
  return armarCuentaCorriente(movimientos).saldo;
}

describe('resumenMontos', () => {
  it('separa acumulado, por valorizar, amortización, PECOSA, otros descuentos y garantía', () => {
    const r = resumenMontos(entrada());
    expect(r.contratado).toBe(11800);
    expect(r.acumulado).toBe(7000);
    expect(r.porValorizar).toBe(4800);
    expect(r.adelanto).toBe(3540);
    expect(r.amortizacion).toBe(2100);
    expect(r.materiales).toBe(300);
    expect(r.otrosDeductivos).toBe(100);
    expect(r.reajuste).toBe(50);
    expect(r.garantiaRetenida).toBe(700);
    // 3540 + 7000 − 2100 − 300 − 100 + 50 − 700
    expect(r.aFavor).toBe(7390);
  });

  it('el saldo es el de la cuenta corriente y la suma de los saldos por cuota; la detracción sin depositar va aparte', () => {
    const filas = cuotas();
    const pagos: PagoResumen[] = [
      { concepto: 'PROVEEDOR', monto: filas[0].neto, idValorizacion: 1 },
      { concepto: 'PROVEEDOR', monto: 1000, idValorizacion: null },
      { concepto: 'DETRACCION', monto: 425, idValorizacion: null },
    ];
    const r = resumenMontos(entrada({ pagos }));
    expect(r.saldo).toBe(saldoCuenta(filas, pagos));
    expect(redondear2(r.cuotas.reduce((a, c) => a + c.saldo, 0) - r.pagosACuenta)).toBe(r.saldo);
    expect(r.cuotas.map((c) => c.pagado)).toEqual([filas[0].neto, 1000, 0]);
    // Se depositan 425 (SUNAT va en soles enteros) y cancelan los 424,80 que se descontaron de la cuota.
    expect(r.pagado.detraccion).toBe(424.8);
    // 12 % de lo facturado (3540 + 2800 + 2100) menos lo cancelado.
    expect(r.detraccionPorDepositar).toBe(redondear2(1012.8 - 424.8));
    expect(redondear2(r.aFavor - r.pagado.total - r.detraccionPorDepositar)).toBe(r.saldo);
  });

  it('un pago que todavía no tiene cuota queda como pago a cuenta y el saldo sigue cuadrando', () => {
    const filas = cuotas();
    const pagos: PagoResumen[] = [{ concepto: 'PROVEEDOR', monto: 20000, idValorizacion: null }];
    const r = resumenMontos(entrada({ pagos }));
    expect(r.cuotas.every((c) => c.saldo === 0)).toBe(true);
    expect(r.pagosACuenta).toBeGreaterThan(0);
    expect(r.saldo).toBe(saldoCuenta(filas, pagos));
  });

  it('al cierre de una valorización deja fuera las siguientes y lo pagado a ellas', () => {
    const filas = cuotas();
    const pagos: PagoResumen[] = [
      { concepto: 'PROVEEDOR', monto: filas[0].neto, idValorizacion: 1 },
      { concepto: 'PROVEEDOR', monto: 500, idValorizacion: 3 },
    ];
    const r = resumenMontos(entrada({ pagos, corte: { tipo: 'VALORIZACION', numero: 1 } }));
    expect(r.cuotas.map((c) => c.id)).toEqual([1, 2]);
    expect(r.acumulado).toBe(4000);
    expect(r.materiales).toBe(0);
    expect(r.pagado.contratista).toBe(filas[0].neto);
    expect(r.pagosACuenta).toBe(0);
    expect(r.saldo).toBe(filas[1].neto);
  });

  it('la devolución de la garantía la saca de «retenida» y entra a la cuenta', () => {
    const filas = cuotas();
    const devolucion: CuotaResumen = {
      ...filas[1], id: 4, tipo: 'GARANTIA', numero: 1, valorizado: 0, amortizacion: 0, facturable: 700, renta4ta: 0, detraccion: 0,
      detraccionSoles: 0, retencionIgv: 0, garantia: -700, descuentos: 100, materiales: 100, reajuste: 0, neto: 600,
    };
    const todas = [...filas, devolucion];
    const r = resumenMontos(entrada({ cuotas: todas }));
    expect(r.garantiaRetenida).toBe(0);
    expect(r.materiales).toBe(400);
    expect(r.saldo).toBe(saldoCuenta(todas, []));
    expect(redondear2(r.aFavor - r.pagado.total - r.detraccionPorDepositar)).toBe(r.saldo);
  });

  it('en dólares convierte la detracción depositada en soles con la proporción de cada cuota', () => {
    const enDolares = cuotas().map((c) => ({ ...c, detraccionSoles: Math.round(c.detraccion * 3.5) }));
    const r = resumenMontos(
      entrada({ cuotas: enDolares, detraccionOrden: { monto: 1416, soles: 4956 }, pagos: [{ concepto: 'DETRACCION', monto: enDolares[0].detraccionSoles, idValorizacion: null }] }),
    );
    expect(r.pagado.detraccion).toBe(enDolares[0].detraccion);
  });

  it('suma los adicionales de la misma moneda al total combinado', () => {
    const base = { idContrato: 9, numeroDocumento: 'OS-000015', monedaSimbolo: 'S/', mismaMoneda: true };
    const r = resumenMontos(
      entrada({
        adicionales: [
          { ...base, idDocumento: 50, contratado: 1000, acumulado: 400, saldo: 120 },
          { ...base, idDocumento: 51, contratado: 500, acumulado: 0, saldo: null },
          { ...base, idDocumento: 52, contratado: 999, acumulado: 9, saldo: 9, mismaMoneda: false, monedaSimbolo: '$' },
        ],
      }),
    );
    expect(r.combinado).toEqual({ contratado: 13300, acumulado: 7400, saldo: redondear2(r.saldo + 120) });
  });
});
