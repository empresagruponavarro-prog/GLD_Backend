import { calcularResumenCc, montoDePresupuesto, presupuestoParaCc } from './sincronizar-cc.js';

describe('calcularResumenCc (DG15)', () => {
  it('sin presupuestos: monto 0 y sin estado', () => {
    expect(calcularResumenCc([])).toEqual({ monto: 0, estado: null });
  });

  it('con aprobados suma solo los aprobados (Principal y adicionales) y toma el estado más avanzado', () => {
    const r = calcularResumenCc([
      { estado: 'APROBADO', costoDirecto: 1000, costoFases: 1000 },
      { estado: 'APROBADO', costoDirecto: 250.5, costoFases: 250.5 }, // adicional aprobado
      { estado: 'EN_REVISION', costoDirecto: 9999, costoFases: 9999 }, // aún no cuenta
    ]);
    expect(r).toEqual({ monto: 1250.5, estado: 'APROBADO' });
  });

  it('sin aprobados suma los vigentes (lo que se está armando)', () => {
    const r = calcularResumenCc([
      { estado: 'EN_DESARROLLO', costoDirecto: 300, costoFases: 300 },
      { estado: 'EN_REVISION', costoDirecto: 200, costoFases: 200 },
    ]);
    expect(r).toEqual({ monto: 500, estado: 'EN_REVISION' });
  });

  it('los anulados no cuentan ni en el monto ni en el estado', () => {
    const r = calcularResumenCc([
      { estado: 'ANULADO', costoDirecto: 5000, costoFases: 5000 },
      { estado: 'EN_DESARROLLO', costoDirecto: 100, costoFases: 100 },
    ]);
    expect(r).toEqual({ monto: 100, estado: 'EN_DESARROLLO' });
    expect(calcularResumenCc([{ estado: 'ANULADO', costoDirecto: 1, costoFases: 1 }])).toEqual({ monto: 0, estado: null });
  });

  it('usa el mayor entre la cabecera y la suma de las fases de cada presupuesto', () => {
    const r = calcularResumenCc([
      { estado: 'APROBADO', costoDirecto: 0, costoFases: 400 }, // cabecera atrasada
      { estado: 'APROBADO', costoDirecto: 600, costoFases: 100 },
    ]);
    expect(r.monto).toBe(1000);
  });

  it('CC 758 (tres Principales aprobados y un adicional): suma los cuatro', () => {
    const r = calcularResumenCc([
      { estado: 'APROBADO', costoDirecto: 54642.44, costoFases: 54642.44 },
      { estado: 'APROBADO', costoDirecto: 16446.45, costoFases: 16446.45 },
      { estado: 'APROBADO', costoDirecto: 3553.3, costoFases: 3553.3 },
      { estado: 'APROBADO', costoDirecto: 12540.2, costoFases: 12540.2 },
    ]);
    expect(r).toEqual({ monto: 87182.39, estado: 'APROBADO' });
  });
});

describe('monto del centro de costos sobre el Meta (plan 14, N-8)', () => {
  /** PPTO-2026-351: Base 16 535,37 y Meta 16 343,47, con GG 3 000, utilidad 1 000 y viáticos 1 000. */
  const fila = (estado: string, subTotal: string) => ({
    estado_ppto: estado,
    CostoDirecto: '16535.37',
    CostoDirectoMeta: '16343.47',
    SubTotalSinIGV: subTotal,
    GastosGenerales: '3000',
    Utilidad: '1000',
    Viaticos: '1000',
    CajaChica: null,
    DsctoComercial: '0',
  });
  const monto = (estado: string, subTotal: string) => montoDePresupuesto(presupuestoParaCc(fila(estado, subTotal), 16535.37));

  it('mientras se arma vale el Meta', () => {
    for (const estado of ['EN_DESARROLLO', 'EN_REVISION', 'OBSERVADO']) expect(monto(estado, '21343.47')).toBe(16343.47);
  });

  it('aprobado con la liquidación sobre el Meta, vale el Meta', () => {
    for (const estado of ['APROBADO', 'ENTREGADO', 'LIQUIDADO']) expect(monto(estado, '21343.47')).toBe(16343.47);
  });

  it('aprobado antes del cambio (liquidación sobre el Base) conserva el Base; el anulado también', () => {
    expect(monto('APROBADO', '21535.37')).toBe(16535.37);
    expect(monto('ANULADO', '21343.47')).toBe(16535.37);
  });

  it('sin Meta propio vale el Base', () => {
    expect(montoDePresupuesto(presupuestoParaCc({ estado_ppto: 'EN_DESARROLLO', CostoDirecto: '500', CostoDirectoMeta: null }, 0))).toBe(500);
  });

  it('el resumen suma cada presupuesto con su regla', () => {
    const r = calcularResumenCc([presupuestoParaCc(fila('APROBADO', '21343.47'), 0), presupuestoParaCc(fila('APROBADO', '21535.37'), 0)]);
    expect(r).toEqual({ monto: 32878.84, estado: 'APROBADO' });
  });
});

