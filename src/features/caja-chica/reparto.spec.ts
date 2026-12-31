import { errorReparto, type ContextoReparto, type FilaReparto } from './reparto.js';

const ctx = (p: Partial<ContextoReparto> = {}): ContextoReparto => ({ conPaquetes: new Set([1, 2]), ...p });
const fila = (id_centro_costo: number, id_ppto_paquete: number | null | undefined, monto: number): FilaReparto => ({ id_centro_costo, id_ppto_paquete, monto });

describe('caja chica · reparto del gasto', () => {
  it('acepta una fila o varias que suman el total al céntimo', () => {
    expect(errorReparto([fila(1, 10, 300)], 300, ctx())).toBeNull();
    expect(errorReparto([fila(1, 10, 33.33), fila(1, 11, 33.33), fila(2, null, 33.34)], 100, ctx())).toBeNull();
    expect(errorReparto([fila(1, 10, 0.1), fila(2, 20, 0.2)], 0.3, ctx())).toBeNull();
  });

  it('rechaza lo que no cuadra, está vacío o tiene montos en cero', () => {
    expect(errorReparto([fila(1, 10, 33.33), fila(1, 11, 33.33), fila(2, 20, 33.33)], 100, ctx())?.codigo).toBe('REPARTO_NO_CUADRA');
    expect(errorReparto([], 100, ctx())?.codigo).toBe('REPARTO_NO_CUADRA');
    expect(errorReparto([fila(1, 10, 100), fila(2, 20, 0)], 100, ctx())?.codigo).toBe('REPARTO_NO_CUADRA');
  });

  it('pide el paquete solo si la obra tiene paquetes; «gasto general» es una elección válida', () => {
    expect(errorReparto([fila(1, undefined, 50)], 50, ctx())?.codigo).toBe('PAQUETE_REQUERIDO');
    expect(errorReparto([fila(1, null, 50)], 50, ctx())).toBeNull();
    expect(errorReparto([fila(9, undefined, 50)], 50, ctx())).toBeNull();
  });

  it('no repite la pareja obra y paquete', () => {
    expect(errorReparto([fila(1, 10, 20), fila(1, 10, 30)], 50, ctx())?.codigo).toBe('REPARTO_REPETIDO');
    expect(errorReparto([fila(9, undefined, 20), fila(9, null, 30)], 50, ctx())?.codigo).toBe('REPARTO_REPETIDO');
    expect(errorReparto([fila(1, 10, 20), fila(1, null, 30)], 50, ctx())).toBeNull();
  });

  it('en el fondo fijo todo queda en su obra', () => {
    expect(errorReparto([fila(1, 10, 20), fila(2, 20, 30)], 50, ctx({ id_centro_costo_fondo: 1 }))?.codigo).toBe('REPARTO_FUERA_DE_OBRA');
    expect(errorReparto([fila(1, 10, 20), fila(1, 11, 30)], 50, ctx({ id_centro_costo_fondo: 1 }))).toBeNull();
  });
});
