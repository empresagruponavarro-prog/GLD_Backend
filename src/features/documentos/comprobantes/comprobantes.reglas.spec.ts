import {
  anioDe,
  claveDuplicado,
  errorDeFecha,
  errorDeImporte,
  esTipoComprobante,
  importeFirmado,
  llevaImporte,
  separarNumero,
  superaLaOrden,
  unirNumero,
} from './comprobantes.reglas.js';

describe('comprobantes: reglas (plan 20, F6)', () => {
  it('separa la serie del número en el primer guion y los une de nuevo', () => {
    expect(separarNumero('F001-4567')).toEqual({ serie: 'F001', numero: '4567' });
    expect(separarNumero('  T001-0000-12 ')).toEqual({ serie: 'T001', numero: '0000-12' });
    expect(separarNumero('4567')).toEqual({ serie: '', numero: '4567' });
    expect(unirNumero('F001', '4567')).toBe('F001-4567');
    expect(unirNumero('', '4567')).toBe('4567');
    expect(unirNumero(null, '4567')).toBe('4567');
  });

  it('el año sale de la fecha de emisión', () => {
    expect(anioDe('2026-12-18')).toBe(2026);
  });

  it('las guías no llevan importe y la nota de crédito resta', () => {
    expect(llevaImporte('GUIA_REMISION')).toBe(false);
    expect(llevaImporte('GUIA_TRANSPORTISTA')).toBe(false);
    expect(llevaImporte('FACTURA')).toBe(true);
    expect(importeFirmado('FACTURA', 100)).toBe(100);
    expect(importeFirmado('NOTA_CREDITO', 30)).toBe(-30);
    expect(importeFirmado('GUIA_REMISION', 50)).toBe(0);
    expect(importeFirmado('FACTURA', null)).toBe(0);
  });

  it('valida el importe según el tipo', () => {
    expect(errorDeImporte('GUIA_REMISION', 10, true)).toMatch(/no llevan importe/);
    expect(errorDeImporte('GUIA_REMISION', null, true)).toBeNull();
    expect(errorDeImporte('FACTURA', null, true)).toMatch(/indique el importe/);
    expect(errorDeImporte('FACTURA', null, false)).toBeNull();
    expect(errorDeImporte('BOLETA', 0, true)).toMatch(/mayor a 0/);
    expect(errorDeImporte('RECIBO_HONORARIOS', 250.5, true)).toBeNull();
  });

  it('la suma no puede pasar del total de la orden; una nota de crédito deja lugar', () => {
    expect(superaLaOrden(1000, [600], 400)).toBe(false);
    expect(superaLaOrden(1000, [600], 400.01)).toBe(true);
    expect(superaLaOrden(1000, [600, -100], 500)).toBe(false);
    expect(superaLaOrden(1000, [600, -100], 500.5)).toBe(true);
    expect(superaLaOrden(null, [9999], 1)).toBe(false);
  });

  it('la clave de duplicado distingue proveedor, tipo, serie y número sin mirar mayúsculas', () => {
    expect(claveDuplicado(7, 'FACTURA', 'f001', '45')).toBe(claveDuplicado(7, 'FACTURA', 'F001', '45 '));
    expect(claveDuplicado(7, 'FACTURA', 'F001', '45')).not.toBe(claveDuplicado(8, 'FACTURA', 'F001', '45'));
    expect(claveDuplicado(7, 'FACTURA', 'F001', '45')).not.toBe(claveDuplicado(7, 'BOLETA', 'F001', '45'));
    expect(claveDuplicado(null, 'FACTURA', '', '45')).toBe('0|FACTURA||45');
  });

  it('reconoce los seis tipos y rechaza otros', () => {
    for (const t of ['FACTURA', 'BOLETA', 'RECIBO_HONORARIOS', 'NOTA_CREDITO', 'GUIA_REMISION', 'GUIA_TRANSPORTISTA']) expect(esTipoComprobante(t)).toBe(true);
    expect(esTipoComprobante('OTRO')).toBe(false);
  });

  it('la fecha de emisión debe ser válida y no futura', () => {
    expect(errorDeFecha('2026-12-17', '2026-12-18')).toBeNull();
    expect(errorDeFecha('2026-12-19', '2026-12-18')).toMatch(/futura/);
    expect(errorDeFecha('2026-02-30', '2026-12-18')).toMatch(/no es válida/);
    expect(errorDeFecha('18/12/2026', '2026-12-18')).toMatch(/no es válida/);
  });
});
