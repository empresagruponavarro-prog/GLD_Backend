import {
  errorAjuste,
  errorCierre,
  errorGasto,
  saldoDelFondo,
  siguienteNumeroRendicion,
  transicion,
  type ContextoAjuste,
  type ContextoGasto,
  type DatosGasto,
} from './caja-chica.reglas.js';

const gasto = (p: Partial<DatosGasto> = {}): DatosGasto => ({ fecha: '2026-11-24', monto: 100, descripcion: 'Movilidad', destino: 'TALLER', comprobante: null, nota: null, ...p });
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
    expect(errorGasto(gasto({ comprobante: 'F001-123' }), ctx())).toBeNull();
  });
  it('rechaza fondo cerrado, monto en cero, fecha futura y comprobante repetido', () => {
    expect(errorGasto(gasto(), ctx({ fondoAbierto: false }))).toMatch(/cerrado/);
    expect(errorGasto(gasto({ monto: 0 }), ctx())).toMatch(/mayor que cero/);
    expect(errorGasto(gasto({ fecha: '2026-12-05' }), ctx())).toMatch(/futura/);
    expect(errorGasto(gasto({ comprobante: 'f001-1' }), ctx({ comprobanteRepetido: true }))).toMatch(/F001-1/);
  });
  it('un gasto mayor al saldo exige nota', () => {
    expect(errorGasto(gasto({ monto: 600 }), ctx())).toMatch(/supera el saldo/);
    expect(errorGasto(gasto({ monto: 600, nota: 'Compra urgente autorizada' }), ctx())).toBeNull();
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
});
