import { aComprar, envioAbierto, envioAtendido, estadoEnvio, estadoPlantilla, faltaPrecio, pendienteDeSalida, progresoEnvios, type EstadoEnvio, type LineaEstadoEnvio } from './estado-envio.js';

const linea = (o: Partial<LineaEstadoEnvio> = {}): LineaEstadoEnvio => ({ cantidad: 10, cantidadAlmacen: 0, idProveedor: 1, precio: 5, recibida: 0, despachada: 0, ...o });
const base = { anulado: false, cerrado: false, aprobado: false };

describe('estadoEnvio (RN-36)', () => {
  it('anulado manda sobre todo', () => {
    expect(estadoEnvio({ ...base, anulado: true, cerrado: true, aprobado: true, lineas: [linea()] })).toBe('ANULADO');
  });

  it('sin líneas está solo programado', () => {
    expect(estadoEnvio({ ...base, lineas: [] })).toBe('PROGRAMADO');
  });

  it('antes de aprobar: sin proveedor o precio en lo que se compra → por definir precios; completo → listo para aprobar', () => {
    expect(estadoEnvio({ ...base, lineas: [linea(), linea({ precio: null })] })).toBe('POR_DEFINIR_PRECIOS');
    expect(estadoEnvio({ ...base, lineas: [linea({ idProveedor: null })] })).toBe('POR_DEFINIR_PRECIOS');
    expect(estadoEnvio({ ...base, lineas: [linea(), linea({ cantidad: 3 })] })).toBe('LISTO_PARA_APROBAR');
  });

  it('lo que sale del stock no pide precio ni proveedor', () => {
    const delStock = linea({ cantidadAlmacen: 10, precio: null, idProveedor: null });
    expect(faltaPrecio(delStock)).toBe(false);
    expect(estadoEnvio({ ...base, lineas: [delStock] })).toBe('LISTO_PARA_APROBAR');
    // pero si solo sale parte del stock, el resto se compra y sí pide precio
    expect(faltaPrecio(linea({ cantidadAlmacen: 4, precio: null }))).toBe(true);
  });

  it('aprobado: en compra hasta que se recibe todo lo comprado; luego en almacén', () => {
    const ap = { ...base, aprobado: true };
    expect(estadoEnvio({ ...ap, lineas: [linea()] })).toBe('EN_COMPRA');
    expect(estadoEnvio({ ...ap, lineas: [linea({ recibida: 6 })] })).toBe('EN_COMPRA');
    expect(estadoEnvio({ ...ap, lineas: [linea({ recibida: 10 })] })).toBe('EN_ALMACEN');
    expect(estadoEnvio({ ...ap, lineas: [linea({ cantidadAlmacen: 10 })] })).toBe('EN_ALMACEN');
    expect(estadoEnvio({ ...ap, lineas: [linea({ cantidadAlmacen: 4, recibida: 6 })] })).toBe('EN_ALMACEN');
  });

  it('despachado parcial y totalmente', () => {
    const ap = { ...base, aprobado: true };
    expect(estadoEnvio({ ...ap, lineas: [linea({ recibida: 10, despachada: 3 })] })).toBe('DESPACHO_PARCIAL');
    expect(estadoEnvio({ ...ap, lineas: [linea({ recibida: 10, despachada: 10 }), linea({ cantidadAlmacen: 2, cantidad: 2, despachada: 2 })] })).toBe('DESPACHADO');
    expect(estadoEnvio({ ...ap, lineas: [linea({ recibida: 10, despachada: 10 }), linea({ cantidad: 2, despachada: 0 })] })).toBe('DESPACHO_PARCIAL');
  });

  it('cerrar con motivo: completo es despachado y con faltantes queda «cerrado con faltantes»', () => {
    const c = { ...base, aprobado: true, cerrado: true };
    expect(estadoEnvio({ ...c, lineas: [linea({ despachada: 10 })] })).toBe('DESPACHADO');
    expect(estadoEnvio({ ...c, lineas: [linea({ despachada: 4 })] })).toBe('CERRADO_CON_FALTANTES');
    expect(estadoEnvio({ ...c, lineas: [linea()] })).toBe('CERRADO_CON_FALTANTES');
  });
});

describe('ayudas', () => {
  it('aComprar y pendienteDeSalida no bajan de cero', () => {
    expect(aComprar({ cantidad: 5, cantidadAlmacen: 8 })).toBe(0);
    expect(aComprar({ cantidad: 5, cantidadAlmacen: 2 })).toBe(3);
    expect(pendienteDeSalida({ cantidad: 5, despachada: 8 })).toBe(0);
    expect(pendienteDeSalida({ cantidad: 5, despachada: 2 })).toBe(3);
  });

  it('un envío está atendido si se despachó o se cerró; abierto si no está atendido ni anulado (RN-43, RN-47)', () => {
    expect(envioAtendido('DESPACHADO')).toBe(true);
    expect(envioAtendido('CERRADO_CON_FALTANTES')).toBe(true);
    expect(envioAtendido('EN_COMPRA')).toBe(false);
    expect(envioAbierto('EN_COMPRA')).toBe(true);
    expect(envioAbierto('ANULADO')).toBe(false);
    expect(envioAbierto('DESPACHADO')).toBe(false);
  });

  it('una plantilla con alguna cantidad vacía o en cero es «Incompleta»; vacía también (RN-34)', () => {
    expect(estadoPlantilla([1, 2, 3])).toBe('COMPLETA');
    expect(estadoPlantilla([1, null])).toBe('INCOMPLETA');
    expect(estadoPlantilla([1, 0])).toBe('INCOMPLETA');
    expect(estadoPlantilla([])).toBe('INCOMPLETA');
  });
});

describe('progresoEnvios (RN-43)', () => {
  const e = (estado: EstadoEnvio, origen: 'EMPRESA' | 'CLIENTE' = 'EMPRESA') => ({ origen, estado });

  it('sin envíos programados faltan los tres por defecto', () => {
    expect(progresoEnvios([])).toEqual({ total: 3, atendidos: 0 });
  });

  it('cuenta despachados y cerrados con faltantes como atendidos', () => {
    expect(progresoEnvios([e('DESPACHADO'), e('CERRADO_CON_FALTANTES'), e('EN_COMPRA')])).toEqual({ total: 3, atendidos: 2 });
  });

  it('los del cliente no cuentan', () => {
    expect(progresoEnvios([e('DESPACHADO'), e('DESPACHADO', 'CLIENTE')])).toEqual({ total: 3, atendidos: 1 });
  });

  it('un envío anulado deja de ser exigible; uno agregado sube el total', () => {
    expect(progresoEnvios([e('DESPACHADO'), e('DESPACHADO'), e('ANULADO')])).toEqual({ total: 2, atendidos: 2 });
    expect(progresoEnvios([e('DESPACHADO'), e('DESPACHADO'), e('DESPACHADO'), e('PROGRAMADO')])).toEqual({ total: 4, atendidos: 3 });
  });
});
