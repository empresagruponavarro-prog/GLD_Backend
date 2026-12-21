import { MAX_FOTOS, carpetaCotizacion, errorArchivo, tipoDeArchivo, type LineaConArchivos } from './archivos-cotizacion.js';

const producto = (extra: Partial<LineaConArchivos> = {}): LineaConArchivos => ({ tipoProducto: 'PRODUCTO', cotiza: true, fotos: 0, fichas: 0, ...extra });

describe('archivos de una línea cotizada', () => {
  it('toma el PDF como ficha técnica y las imágenes como fotos', () => {
    expect(tipoDeArchivo('ficha.PDF')).toBe('FICHA');
    expect(tipoDeArchivo('pc.jpg')).toBe('FOTO');
    expect(tipoDeArchivo('pc.jpeg')).toBe('FOTO');
    expect(tipoDeArchivo('pc.png')).toBe('FOTO');
  });

  it('admite hasta 3 fotos y 1 ficha por producto', () => {
    expect(errorArchivo(producto({ fotos: MAX_FOTOS - 1, fichas: 1 }), 'FOTO')).toBeNull();
    expect(errorArchivo(producto({ fotos: 3 }), 'FOTO')).toContain('3 fotos');
    expect(errorArchivo(producto({ fotos: 3 }), 'FICHA')).toBeNull();
    expect(errorArchivo(producto({ fichas: 1 }), 'FICHA')).toContain('ficha');
  });

  it('no admite archivos en servicios ni en ítems que el proveedor no cotiza', () => {
    expect(errorArchivo(producto({ tipoProducto: 'SERVICIO' }), 'FOTO')).toContain('productos');
    expect(errorArchivo(producto({ cotiza: false }), 'FOTO')).toContain('no cotiza');
  });

  it('guarda los archivos en la carpeta de su cotización', () => {
    expect(carpetaCotizacion(12)).toBe('compras/cotizaciones/12');
  });
});
