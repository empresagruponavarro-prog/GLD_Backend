import {
  agruparPorEmpresa,
  errorAprobacion,
  errorRevision,
  errorSolicitante,
  estadoPagoRendicion,
  avisosGasto,
  desglosarIgv,
  errorAjuste,
  errorCierre,
  errorGasto,
  errorRendicion,
  r2,
  saldoDelFondo,
  siguienteNumeroExceso,
  siguienteNumeroRendicion,
  transicion,
  type ContextoAjuste,
  type ContextoAvisos,
  type ContextoGasto,
  type DatosGasto,
  errorConstitucion,
  errorDevolucion,
  lunesDeSemana,
  rendicionSemanalPendiente, errorCierreNuevo, errorDeposito, excesoDeCaja, sobranteDeCaja } from './caja-chica.reglas.js';

const gasto = (p: Partial<DatosGasto> = {}): DatosGasto => ({ fecha: '2026-11-24', monto: 100, descripcion: 'Movilidad', id_centro_costo: 7, tipo_comprobante: 'SIN_COMPROBANTE', ...p });
const factura = (p: Partial<DatosGasto> = {}) => gasto({ tipo_comprobante: 'FACTURA', comprobante: 'F001-123', proveedor_ruc: '20123456789', proveedor_nombre: 'Fierrosol SAC', ...p });
const avisos = (p: Partial<ContextoAvisos> = {}): ContextoAvisos => ({ operacionRepetida: false, cierreRendicion: null, archivos: 1, movilidadDelDia: 0, topeMovilidad: null, ...p });
const ctx = (p: Partial<ContextoGasto> = {}): ContextoGasto => ({ hoy: '2026-12-01', saldo: 500, fondoAbierto: true, comprobanteRepetido: false, ...p });
const ajuste = (p: Partial<ContextoAjuste> = {}): ContextoAjuste => ({ estado: 'ABIERTO', entregado: 3000, gastadoSinReponer: 1000, rendicionesSinAprobar: 0, ...p });

describe('caja chica · saldo', () => {
  it('el saldo es lo entregado menos lo gastado sin reponer', () => {
    expect(saldoDelFondo(3000, 2871.12)).toBe(128.88);
  });
});

describe('caja chica · gasto', () => {
  it('acepta un gasto válido, con o sin comprobante', () => {
    expect(errorGasto(gasto(), ctx())).toBeNull();
    expect(errorGasto(factura(), ctx())).toBeNull();
  });
  it('rechaza fondo cerrado, monto en cero, fecha futura y comprobante repetido', () => {
    expect(errorGasto(gasto(), ctx({ fondoAbierto: false }))).toMatch(/cerrado/);
    expect(errorGasto(gasto({ monto: 0 }), ctx())).toMatch(/mayor que cero/);
    expect(errorGasto(gasto({ fecha: '2026-12-05' }), ctx())).toMatch(/futura/);
    expect(errorGasto(factura({ comprobante: 'f001-1' }), ctx({ comprobanteRepetido: true }))).toMatch(/F001-1/);
    expect(errorGasto(factura({ comprobante: 'f001-1' }), ctx({ comprobanteRepetido: true, repetidoEn: 'la caja chica de Renzo' }))).toMatch(/ya existe.*Renzo/);
  });

  it('rechaza un número de operación ya registrado en cualquier fondo', () => {
    expect(errorGasto(factura(), ctx({ operacionRepetida: true, operacion: '00613389', operacionRepetidaEn: 'la caja chica de Renzo' }))).toMatch(/00613389 ya existe.*Renzo/);
    expect(errorGasto(factura(), ctx({ operacionRepetida: false }))).toBeNull();
  });
  it('un gasto mayor al saldo exige nota', () => {
    expect(errorGasto(gasto({ monto: 600 }), ctx())).toMatch(/supera el saldo/);
    expect(errorGasto(gasto({ monto: 600, nota: 'Compra urgente autorizada' }), ctx())).toBeNull();
  });
});

describe('caja chica · datos del formato de rendición (plan 19)', () => {
  it('todo gasto va a un centro de costos', () => {
    expect(errorGasto(gasto({ id_centro_costo: null }), ctx())).toMatch(/centro de costos/);
  });

  it('con comprobante pide número y proveedor: RUC y razón social en factura y recibo, el comercio en boleta y ticket', () => {
    expect(errorGasto(factura({ comprobante: ' ' }), ctx())).toMatch(/número del comprobante/);
    expect(errorGasto(factura({ proveedor_ruc: '2012345' }), ctx())).toMatch(/RUC/);
    expect(errorGasto(factura({ tipo_comprobante: 'RECIBO_HONORARIOS', proveedor_nombre: '' }), ctx())).toMatch(/razón social/);
    expect(errorGasto(gasto({ tipo_comprobante: 'BOLETA', comprobante: 'B001-1' }), ctx())).toMatch(/nombre del comercio/);
    expect(errorGasto(gasto({ tipo_comprobante: 'TICKET', comprobante: '55', proveedor_nombre: 'Ferretería' }), ctx())).toBeNull();
  });

  it('en una factura la base más el IGV da el total; el 18 % sale solo y se puede corregir', () => {
    expect(desglosarIgv(95)).toEqual({ base: 80.51, igv: 14.49 });
    expect(desglosarIgv(23.4)).toEqual({ base: 19.83, igv: 3.57 });
    expect(errorGasto(factura({ base: 80.51, igv: 14.49, monto: 95 }), ctx())).toBeNull();
    expect(errorGasto(factura({ base: 95, igv: 0, monto: 95 }), ctx())).toBeNull();
    expect(errorGasto(factura({ base: 80, igv: 14, monto: 95 }), ctx())).toMatch(/base más el IGV/);
    expect(errorGasto(factura({ base: 95, monto: 100 }), ctx())).toMatch(/base más el IGV/);
  });

  it('la movilidad lleva origen, destino y motivo', () => {
    expect(errorGasto(gasto({ es_movilidad: true, origen: 'Oficina central' }), ctx())).toMatch(/origen, destino y motivo/);
    expect(errorGasto(gasto({ es_movilidad: true, origen: 'Oficina', destino_movilidad: 'Tienda', motivo_movilidad: 'Visita' }), ctx())).toBeNull();
  });

  it('para rendir, cada gasto necesita su centro de costos y su evidencia o la autorización escrita', () => {
    const g = { descripcion: 'Taxi', id_centro_costo: 7, archivos: 1, sin_evidencia_nota: null };
    expect(errorRendicion([g])).toBeNull();
    expect(errorRendicion([g, { ...g, archivos: 0 }])).toMatch(/1 gasto\(s\) sin evidencia/);
    expect(errorRendicion([{ ...g, archivos: 0, sin_evidencia_nota: 'Se perdió la captura' }])).toBeNull();
    expect(errorRendicion([{ ...g, id_centro_costo: null }])).toMatch(/sin centro de costos/);
  });

  it('avisa sin bloquear: evidencia, operación repetida, fecha fuera de la rendición y tope de movilidad', () => {
    const g = { fecha: '2026-11-24', es_movilidad: true };
    expect(avisosGasto(g, avisos())).toEqual([]);
    expect(avisosGasto(g, avisos({ archivos: 0, operacionRepetida: true, cierreRendicion: '2026-11-23' }))).toHaveLength(3);
    expect(avisosGasto(g, avisos({ movilidadDelDia: 45 }))).toEqual([]); // sin tope definido no avisa
    expect(avisosGasto(g, avisos({ movilidadDelDia: 45, topeMovilidad: 40 }))[0]).toMatch(/pasa el tope/);
    expect(avisosGasto(g, avisos({ movilidadDelDia: 40, topeMovilidad: 40 }))).toEqual([]);
  });
});

/** Las dos rendiciones reales en Excel que este formato reemplaza (octubre y noviembre). */
describe('caja chica · casos reales', () => {
  const movilidad = (monto: number, tipo: 'SIN_COMPROBANTE' = 'SIN_COMPROBANTE') =>
    gasto({ monto, tipo_comprobante: tipo, es_movilidad: true, origen: 'Tienda', destino_movilidad: 'Oficina central', motivo_movilidad: 'Visita técnica' });

  it('visita técnica: 9 movilidades sin comprobante por S/ 94.70', () => {
    const montos = [8.9, 14.9, 3, 22.4, 8.2, 5, 12.4, 9.5, 10.4];
    for (const m of montos) expect(errorGasto(movilidad(m), ctx())).toBeNull();
    expect(r2(montos.reduce((a, m) => a + m, 0))).toBe(94.7);
  });

  it('caja de taller: facturas con su desglose y gastos de tiendas por S/ 1,063.80', () => {
    const facturas = [19, 50, 95, 36, 23.4, 49.9, 78, 65, 129.5];
    const otros = [35, 170, 25, 85, 18, 35, 150];
    for (const m of facturas) expect(errorGasto(factura({ monto: m, ...desglosarIgv(m) }), ctx({ saldo: 2000 }))).toBeNull();
    for (const m of otros) expect(errorGasto(gasto({ monto: m }), ctx({ saldo: 2000 }))).toBeNull();
    expect(r2([...facturas, ...otros].reduce((a, m) => a + m, 0))).toBe(1063.8);
  });
});

describe('caja chica · ajuste y cierre del fondo', () => {
  it('permite subir el monto con motivo', () => {
    expect(errorAjuste(3500, 'Los gastos del mes superan el fondo', ajuste())).toBeNull();
  });
  it('rechaza sin motivo, igual, menor a lo gastado o con rendición sin aprobar', () => {
    expect(errorAjuste(3500, '  ', ajuste())).toMatch(/motivo/);
    expect(errorAjuste(3000, 'x', ajuste())).toMatch(/igual/);
    expect(errorAjuste(900, 'x', ajuste())).toMatch(/menor a lo ya gastado/);
    expect(errorAjuste(3500, 'x', ajuste({ rendicionesSinAprobar: 1 }))).toMatch(/sin aprobar/);
    expect(errorAjuste(3500, 'x', ajuste({ estado: 'CERRADO' }))).toMatch(/cerrado/);
  });
  it('solo cierra un fondo sin gastos pendientes de reponer', () => {
    expect(errorCierre('ABIERTO', 0)).toBeNull();
    expect(errorCierre('ABIERTO', 10)).toMatch(/no se reponen/);
    expect(errorCierre('CERRADO', 0)).toMatch(/ya está cerrado/);
  });
});

describe('caja chica · estados de la rendición', () => {
  it('sigue el recorrido enviar → aprobar → pagar', () => {
    expect(transicion('BORRADOR', 'enviar')).toEqual({ hacia: 'EN_REVISION' });
    expect(transicion('EN_REVISION', 'aprobar')).toEqual({ hacia: 'APROBADA' });
    expect(transicion('APROBADA', 'pagar')).toEqual({ hacia: 'PAGADA' });
  });
  it('permite observar y reenviar', () => {
    expect(transicion('EN_REVISION', 'observar')).toEqual({ hacia: 'OBSERVADA' });
    expect(transicion('OBSERVADA', 'enviar')).toEqual({ hacia: 'EN_REVISION' });
  });
  it('no deja pagar sin aprobar ni tocar una pagada', () => {
    expect(transicion('EN_REVISION', 'pagar')).toHaveProperty('error');
    expect(transicion('PAGADA', 'anular')).toHaveProperty('error');
    expect(transicion('ANULADA', 'aprobar')).toHaveProperty('error');
  });
});

describe('caja chica · numeración', () => {
  it('numera RC-0001 y sigue desde el mayor', () => {
    expect(siguienteNumeroRendicion([])).toBe('RC-0001');
    expect(siguienteNumeroRendicion(['RC-0001', 'RC-0007', 'RC-0003'])).toBe('RC-0008');
  });

  it('numera el exceso con el número de apertura y sufijo -A, -B…', () => {
    expect(siguienteNumeroExceso('CCH-000018', [])).toBe('CCH-000018-A');
    expect(siguienteNumeroExceso('CCH-000018', ['cch-000018-a'])).toBe('CCH-000018-B');
    expect(siguienteNumeroExceso(' CCH-000018 ', ['CCH-000018-A', 'CCH-000018-B'])).toBe('CCH-000018-C');
  });
});

describe('rendición: revisión, empresas y pagos (plan 19)', () => {
  it('«Solicitado por» no puede ser quien rinde', () => {
    expect(errorSolicitante(5, 5)).toMatch(/no puede ser quien lo rinde/);
    expect(errorSolicitante(6, 5)).toBeNull();
  });

  it('se revisa una sola vez y solo en revisión; sin revisar no se aprueba la caja chica ni el reembolso', () => {
    expect(errorRevision('BORRADOR', false)).toMatch(/enviada/);
    expect(errorRevision('EN_REVISION', true)).toMatch(/ya está/);
    expect(errorRevision('EN_REVISION', false)).toBeNull();
    expect(errorAprobacion('CAJA_CHICA', false)).toMatch(/revisión/);
    expect(errorAprobacion('REEMBOLSO', false)).toMatch(/revisión/);
    expect(errorAprobacion('FONDO_FIJO', false)).toBeNull();
    expect(errorAprobacion('CAJA_CHICA', true)).toBeNull();
  });

  it('el caso de Renzo: S/ 985.80 de una empresa y S/ 78.00 de otra dan dos documentos', () => {
    const rad = [19, 50, 95, 36, 23.4, 49.9, 35, 170, 25, 85, 18, 35, 65, 129.5, 150].map((monto) => ({ id_empresa: 3, id_centro_costo: monto > 100 ? 2 : 1, monto }));
    expect(agruparPorEmpresa([{ id_empresa: 1, id_centro_costo: 9, monto: 78 }, ...rad])).toEqual([
      { id_empresa: 1, monto: 78, id_centro_costo: 9 },
      { id_empresa: 3, monto: 985.8, id_centro_costo: null },
    ]);
    expect(agruparPorEmpresa([{ id_empresa: null, id_centro_costo: 4, monto: 1 }, { id_empresa: 2, id_centro_costo: 4, monto: 2 }]).map((g) => g.id_empresa)).toEqual([2, null]);
  });

  it('el pago de la rendición es «Pagado» solo cuando todos sus documentos lo están', () => {
    expect(estadoPagoRendicion([])).toBeNull();
    expect(estadoPagoRendicion(['PAGADO', 'PAGADO'])).toBe('PAGADO');
    expect(estadoPagoRendicion(['PAGADO', 'SIN_PROGRAMAR'])).toBe('PARCIAL');
    expect(estadoPagoRendicion(['PROGRAMADO', 'SIN_PROGRAMAR'])).toBe('PROGRAMADO');
    expect(estadoPagoRendicion(['SIN_PROGRAMAR'])).toBe('SIN_PROGRAMAR');
  });
});

describe('fondo fijo de la obra (plan 19, AJ-4)', () => {
  it('se constituye en ejecución; antes solo por emergencia; nunca en un centro cerrado', () => {
    expect(errorConstitucion('EN_EJECUCION', null, false)).toBeNull();
    expect(errorConstitucion('PROXIMO', '  ', false)).toMatch(/emergencia/);
    expect(errorConstitucion(null, 'rotura de tubería', false)).toBeNull();
    expect(errorConstitucion('EN_EJECUCION', null, true)).toMatch(/cerrado/);
  });

  it('un gasto va a la obra del fondo y no pasa del tope', () => {
    const gasto = { fecha: '2026-11-10', monto: 100, descripcion: 'CLAVOS', id_centro_costo: 5, tipo_comprobante: 'SIN_COMPROBANTE' as const };
    const contexto = { hoy: '2026-11-20', saldo: 300, fondoAbierto: true, comprobanteRepetido: false, tope: 100, id_centro_costo_fondo: 5 };
    expect(errorGasto(gasto, contexto)).toBeNull();
    expect(errorGasto({ ...gasto, monto: 100.01 }, contexto)).toMatch(/tope por gasto/);
    expect(errorGasto({ ...gasto, id_centro_costo: 6 }, contexto)).toMatch(/su obra/);
  });

  it('las semanas van de lunes a domingo y solo cuentan las ya cerradas', () => {
    expect(lunesDeSemana('2026-11-09')).toBe('2026-11-09');
    expect(lunesDeSemana('2026-11-15')).toBe('2026-11-09');
    // Hoy es lunes 23: la semana del 16 al 22 ya cerró; el gasto de hoy todavía no se debe.
    const gastos = [{ fecha: '2026-11-11', monto: 10.1 }, { fecha: '2026-11-22', monto: 20.2 }, { fecha: '2026-11-23', monto: 99 }];
    expect(rendicionSemanalPendiente(gastos, '2026-11-23')).toEqual({ desde: '2026-11-09', hasta: '2026-11-22', cantidad: 2, total: 30.3 });
    expect(rendicionSemanalPendiente([{ fecha: '2026-11-23', monto: 5 }], '2026-11-29')).toBeNull();
  });

  it('para cerrar se rinde y repone todo y se devuelve exactamente el saldo', () => {
    const c = { estado: 'ABIERTO' as const, saldo: 300, gastadoSinReponer: 0, rendicionesSinTerminar: 0 };
    expect(errorDevolucion(c, 300)).toBeNull();
    expect(errorDevolucion(c, 250)).toMatch(/saldo a devolver es S\/ 300/);
    expect(errorDevolucion({ ...c, gastadoSinReponer: 40, saldo: 260 }, 260)).toMatch(/no se reponen/);
    expect(errorDevolucion({ ...c, rendicionesSinTerminar: 1 }, 300)).toMatch(/sin terminar/);
  });
});

describe('modelo nuevo de caja chica', () => {
  it('exceso y sobrante salen de lo entregado y lo gastado', () => {
    expect(excesoDeCaja(2000, 2700)).toBe(700);
    expect(sobranteDeCaja(2000, 2700)).toBe(0);
    expect(excesoDeCaja(2000, 1800)).toBe(0);
    expect(sobranteDeCaja(2000, 1800)).toBe(200);
    expect(excesoDeCaja(2000, 2000)).toBe(0);
    expect(sobranteDeCaja(2000, 2000)).toBe(0);
  });

  const cierre = { estado: 'ABIERTO' as const, aperturaPagada: true, gastosSinRendir: 0, rendicionesSinTerminar: 0, sobrante: 0, depositado: false };

  it('cierra solo con la apertura pagada, todo rendido y el sobrante depositado', () => {
    expect(errorCierreNuevo(cierre)).toBeNull();
    expect(errorCierreNuevo({ ...cierre, estado: 'CERRADO' })).toMatch(/ya está cerrado/);
    expect(errorCierreNuevo({ ...cierre, aperturaPagada: false })).toMatch(/apertura/);
    expect(errorCierreNuevo({ ...cierre, gastosSinRendir: 2 })).toMatch(/2 gasto/);
    expect(errorCierreNuevo({ ...cierre, rendicionesSinTerminar: 1 })).toMatch(/sin terminar/);
    expect(errorCierreNuevo({ ...cierre, sobrante: 200 })).toMatch(/depósito del sobrante/);
    expect(errorCierreNuevo({ ...cierre, sobrante: 200, depositado: true })).toBeNull();
  });

  const dep = { estado: 'ABIERTO' as const, gastosSinRendir: 0, rendicionesSinTerminar: 0, sobrante: 200, yaDepositado: false };

  it('el depósito debe ser el sobrante exacto, con fecha y operación', () => {
    expect(errorDeposito(200, '2026-12-28', '0045', '2026-12-28', dep)).toBeNull();
    expect(errorDeposito(150, '2026-12-28', '0045', '2026-12-28', dep)).toMatch(/igual al sobrante/);
    expect(errorDeposito(200, '2026-12-29', '0045', '2026-12-28', dep)).toMatch(/futura/);
    expect(errorDeposito(200, '2026-12-28', '  ', '2026-12-28', dep)).toMatch(/número de operación/);
    expect(errorDeposito(200, '2026-12-28', '0045', '2026-12-28', { ...dep, yaDepositado: true })).toMatch(/ya fue registrado/);
    expect(errorDeposito(200, '2026-12-28', '0045', '2026-12-28', { ...dep, gastosSinRendir: 1 })).toMatch(/Primero rinda/);
    expect(errorDeposito(10, '2026-12-28', '0045', '2026-12-28', { ...dep, sobrante: 0 })).toMatch(/no tiene sobrante/);
  });
});
