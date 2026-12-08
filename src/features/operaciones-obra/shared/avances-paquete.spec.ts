import { acumuladoHasta, serieDeFamilia, type FilaAvancePaquete } from './avances-paquete.js';

const fila = (id_paquete: number, numero_semana: number, avance: number): FilaAvancePaquete => ({ id_paquete, numero_semana, avance });

describe('Avance semanal por paquete (plan 15, RN-13)', () => {
  it('la familia comparte las semanas y, en la misma semana, manda el paquete más nuevo', () => {
    const { avance, origen } = serieDeFamilia([fila(10, 1, 20), fila(10, 2, 30), fila(25, 2, 10), fila(25, 3, 5), fila(99, 4, 50)], [10, 25]);
    expect(avance.slice(0, 5)).toEqual([20, 10, 5, null, null]); // el 99 es de otra familia
    expect(origen.slice(0, 3)).toEqual([10, 25, 25]);
  });

  it('el resultado no depende del orden de las filas', () => {
    const filas = [fila(25, 2, 10), fila(10, 2, 30)];
    expect(serieDeFamilia(filas, [10, 25]).avance[1]).toBe(10);
    expect(serieDeFamilia([...filas].reverse(), [10, 25]).avance[1]).toBe(10);
  });

  it('un 0 escrito anula lo heredado de esa semana', () => {
    expect(acumuladoHasta(serieDeFamilia([fila(10, 1, 40), fila(25, 1, 0)], [10, 25]).avance)).toBe(0);
  });

  it('acumula hasta la semana del corte, con tope 100', () => {
    const serie = [20, null, 30, 60];
    expect(acumuladoHasta(serie, 1)).toBe(20);
    expect(acumuladoHasta(serie, 3)).toBe(50);
    expect(acumuladoHasta(serie)).toBe(100);
  });

  it('sin datos hasta el corte no hay avance (no es 0)', () => {
    expect(acumuladoHasta([null, null, 30], 2)).toBeNull();
    expect(acumuladoHasta([20], 0)).toBeNull();
    expect(acumuladoHasta([20], -3)).toBeNull();
  });
});
