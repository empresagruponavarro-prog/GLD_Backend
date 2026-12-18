import { calcularObra } from './control-avance/motor.js';
import {
  CODIGO_OTROS,
  acumuladoASemanal,
  acumuladoHastaSemana,
  actividadesCompartidas,
  actividadesDePaquete,
  avanceDePaquete,
  partidasDesdeActividades,
  promedioPonderado,
  type ActividadDeObra,
  type FilaActividadObra,
} from './avances-actividad.js';

const act = (id: number, codigo: string, acumulado: number | null, peso = 1): ActividadDeObra => ({ id, codigo, nombre: codigo, peso, acumulado });
const obra = (...lista: ActividadDeObra[]) => new Map(lista.map((a) => [a.id, a]));

describe('operaciones-obra / avances-actividad', () => {
  describe('acumuladoHastaSemana', () => {
    it('toma el último valor informado hasta la semana y no pasa de 100', () => {
      const serie = [10, null, 30, 45, null, 120];
      expect(acumuladoHastaSemana(serie, 2)).toBe(10);
      expect(acumuladoHastaSemana(serie, 5)).toBe(45);
      expect(acumuladoHastaSemana(serie)).toBe(100);
    });

    it('sin nada informado hasta la semana no hay acumulado', () => {
      expect(acumuladoHastaSemana([null, null, 20], 2)).toBeNull();
      expect(acumuladoHastaSemana([])).toBeNull();
    });
  });

  describe('acumuladoASemanal (T-D1)', () => {
    it('convierte el acumulado en lo avanzado en cada semana, saltando las semanas vacías', () => {
      expect(acumuladoASemanal([10, null, 35, 35, 60])).toEqual([10, null, 25, 0, 25]);
    });

    it('lo semanal siempre suma el último acumulado, aunque una corrección lo baje', () => {
      const semanal = acumuladoASemanal([40, 70, 55, 80]);
      expect(semanal).toEqual([40, 30, -15, 25]);
      expect(semanal.reduce<number>((a, v) => a + (v ?? 0), 0)).toBe(80);
    });
  });

  describe('actividadesDePaquete (T-D2)', () => {
    const base = { propias: [], equivalencia: 3, generales: [], otros: 19 };

    it('sin cambios en la obra: la equivalencia de su categoría más las asociaciones generales', () => {
      expect(actividadesDePaquete({ ...base, generales: [1, 2] })).toEqual([3, 1, 2]);
    });

    it('lo que se cambió en la obra reemplaza lo general', () => {
      expect(actividadesDePaquete({ ...base, propias: [7, 7, 8], generales: [1] })).toEqual([7, 8]);
    });

    it('una categoría sin equivalencia ni asociaciones va a «Otros»', () => {
      expect(actividadesDePaquete({ propias: [], equivalencia: null, generales: [], otros: 19 })).toEqual([19]);
      expect(CODIGO_OTROS).toBe('OTROS');
    });

    it('una asociación sin equivalencia también alimenta al paquete', () => {
      expect(actividadesDePaquete({ propias: [], equivalencia: null, generales: [4], otros: 19 })).toEqual([4]);
    });
  });

  describe('avanceDePaquete (RN-79)', () => {
    it('CIVIL = promedio de Obra civil 70, Obras preliminares 100 y Demolición 100 → 90', () => {
      const actividades = obra(act(3, 'OBRA_CIVIL', 70), act(1, 'OBRAS_PRELIMINARES', 100), act(2, 'DEMOLICION', 100));
      const r = avanceDePaquete([3, 1, 2], actividades);
      expect(r.avance).toBe(90);
      expect(r.detalle.map((d) => d.codigo)).toEqual(['OBRA_CIVIL', 'OBRAS_PRELIMINARES', 'DEMOLICION']);
    });

    it('usa los pesos de la obra', () => {
      expect(avanceDePaquete([1, 2], obra(act(1, 'A', 100, 3), act(2, 'B', 0, 1))).avance).toBe(75);
    });

    it('una actividad sin dato cuenta 0 mientras otra del paquete tenga dato', () => {
      expect(avanceDePaquete([1, 2], obra(act(1, 'A', 60), act(2, 'B', null))).avance).toBe(30);
    });

    it('sin dato en ninguna, o con actividades que la obra quitó, no hay avance del paquete', () => {
      expect(avanceDePaquete([1, 2], obra(act(1, 'A', null), act(2, 'B', null))).avance).toBeNull();
      expect(avanceDePaquete([9], obra(act(1, 'A', 50))).avance).toBeNull();
    });

    it('solo promedia las actividades que quedan en la obra (RN-70)', () => {
      expect(avanceDePaquete([1, 9], obra(act(1, 'A', 80))).avance).toBe(80);
    });
  });

  it('el avance de la obra es el promedio simple de sus actividades (RN-27)', () => {
    expect(promedioPonderado([act(1, 'A', 70), act(2, 'B', 30), act(3, 'C', null)])).toBe(33.33);
    expect(promedioPonderado([])).toBe(0);
  });

  it('actividadesCompartidas (RN-30) marca las que alimentan más de un paquete', () => {
    const porPaquete = new Map<number, number[]>([
      [10, [3]],
      [11, [3, 1]],
      [12, [3]],
      [13, [5]],
    ]);
    expect([...actividadesCompartidas(porPaquete)]).toEqual([3]);
  });

  describe('partidasDesdeActividades → motor', () => {
    const filas: FilaActividadObra[] = [
      { id: 2, codigo: 'B', nombre: 'Obra civil', orden: 2, peso: 1, inicio: null, fin: null, acumulados: [20, null, 50] },
      { id: 1, codigo: 'A', nombre: 'Demolición', orden: 1, peso: 1, inicio: '2026-10-05', fin: '2026-10-11', acumulados: [100] },
    ];

    it('arma una partida por actividad, en orden, con el peso como monto y las fechas de la obra por defecto', () => {
      const partidas = partidasDesdeActividades(filas, '2026-10-05', '2026-11-01');
      expect(partidas.map((p) => p.nombre)).toEqual(['Demolición', 'Obra civil']);
      expect(partidas[1].subpartidas[0]).toMatchObject({ item: '02.01', inicio: '2026-10-05', fin: '2026-11-01', monto: 1, avance: [20, null, 30] });
    });

    it('el motor calcula el avance real como el promedio de las actividades', () => {
      const r = calcularObra(
        { estado: 'EN_EJECUCION', inicio: '2026-10-05', fin: '2026-11-01', partidas: partidasDesdeActividades(filas, '2026-10-05', '2026-11-01') },
        '2026-10-28',
      );
      // (100 + 50) / 2
      expect(r.real).toBe(75);
      expect(r.pesoPor).toBe('MONTO');
    });

    it('con pesos distintos manda el peso', () => {
      const pesadas = filas.map((f) => ({ ...f, peso: f.id === 1 ? 3 : 1 }));
      const r = calcularObra({ estado: 'EN_EJECUCION', inicio: '2026-10-05', fin: '2026-11-01', partidas: partidasDesdeActividades(pesadas, '2026-10-05', '2026-11-01') }, '2026-10-28');
      expect(r.real).toBe(87.5);
    });
  });
});
