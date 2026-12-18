import { SEMANAS_AVANCE, type PartidaEntrada } from './control-avance/control-avance.types.js';

/**
 * Avance por actividades de Operaciones (plan 20, F2). **Puro**: sin Nest ni BD.
 *
 * El residente escribe cada semana el avance **acumulado** de cada actividad (RN-26). De ahí salen:
 *  - el avance de la obra, que es el promedio ponderado de sus actividades (RN-27);
 *  - el de cada paquete, que es el promedio de las actividades que le tocan (RN-79);
 *  - la entrada del motor de control de avance (T-D1), que espera el avance **de cada semana**.
 */

/** Actividad que reúne los paquetes sin una equivalencia propia; no se elimina del catálogo. */
export const CODIGO_OTROS = 'OTROS';

export interface ActividadDeObra {
  id: number;
  codigo: string;
  nombre: string;
  /** Peso en el promedio de la obra; nace en 1 (RN-27). */
  peso: number;
  /** Avance acumulado al corte (0-100); `null` = sin dato. */
  acumulado: number | null;
}

const redondear2 = (n: number): number => Math.round(n * 100) / 100;
const esNumero = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** Acumulado hasta la semana indicada (inclusive): el último valor informado hasta ahí. `null` si todavía no hay ninguno. */
export function acumuladoHastaSemana(serie: readonly (number | null | undefined)[], semana: number = SEMANAS_AVANCE): number | null {
  let ultimo: number | null = null;
  for (let i = 0; i < Math.min(semana, serie.length); i++) {
    const v = serie[i];
    if (esNumero(v)) ultimo = v;
  }
  return ultimo === null ? null : Math.min(Math.max(ultimo, 0), 100);
}

/**
 * De los acumulados escritos por el residente al avance **de cada semana** que lee el motor: la diferencia con la última semana
 * informada. La suma de lo semanal siempre es el último acumulado, también cuando una corrección lo baja (entonces la diferencia es negativa).
 */
export function acumuladoASemanal(acumulados: readonly (number | null | undefined)[]): (number | null)[] {
  let previo = 0;
  return acumulados.map((a) => {
    if (!esNumero(a)) return null;
    const delta = redondear2(a - previo);
    previo = a;
    return delta;
  });
}

/**
 * Actividades que le tocan a un paquete (T-D2): las que se le cambiaron en la obra; si no hay, la equivalencia de su categoría más las
 * asociaciones generales (RN-31); si tampoco hay nada, `OTROS` (RN-25: ningún paquete queda sin actividad).
 */
export function actividadesDePaquete(e: { propias: readonly number[]; equivalencia: number | null; generales: readonly number[]; otros: number }): number[] {
  if (e.propias.length > 0) return [...new Set(e.propias)];
  const lista = [...new Set([...(e.equivalencia === null ? [] : [e.equivalencia]), ...e.generales])];
  return lista.length > 0 ? lista : [e.otros];
}

export interface AvanceDePaquete {
  /** Promedio ponderado de sus actividades; `null` si ninguna tiene dato (entonces se usa el avance de la partida). */
  avance: number | null;
  /** De dónde salió el porcentaje (RN-79). */
  detalle: ActividadDeObra[];
}

/**
 * RN-79: el avance de un paquete es el promedio, con los pesos de la obra, de las actividades que le tocan **y que están en la obra**.
 * Si una tiene dato y otra todavía no, la que no tiene cuenta 0. Si ninguna tiene dato, no hay avance (`null`).
 */
export function avanceDePaquete(ids: readonly number[], obra: ReadonlyMap<number, ActividadDeObra>): AvanceDePaquete {
  const detalle = ids.flatMap((id) => {
    const a = obra.get(id);
    return a ? [a] : [];
  });
  if (detalle.every((a) => a.acumulado === null)) return { avance: null, detalle };
  return { avance: promedioPonderado(detalle), detalle };
}

/** RN-27: promedio ponderado de los acumulados (sin dato = 0). Sin peso total no hay avance. */
export function promedioPonderado(actividades: readonly Pick<ActividadDeObra, 'peso' | 'acumulado'>[]): number {
  const peso = actividades.reduce((a, x) => a + x.peso, 0);
  if (peso <= 0) return 0;
  return redondear2(actividades.reduce((a, x) => a + x.peso * (x.acumulado ?? 0), 0) / peso);
}

/**
 * RN-30: actividades que alimentan más de un paquete de la obra. Con ellas el avance del paquete puede pagar trabajo de otro, y la
 * valorización lo avisa.
 */
export function actividadesCompartidas(porPaquete: ReadonlyMap<number, readonly number[]>): Set<number> {
  const usos = new Map<number, number>();
  for (const ids of porPaquete.values()) for (const id of new Set(ids)) usos.set(id, (usos.get(id) ?? 0) + 1);
  return new Set([...usos].filter(([, n]) => n > 1).map(([id]) => id));
}

export interface FilaActividadObra {
  id: number;
  codigo: string;
  nombre: string;
  orden: number;
  peso: number;
  /** `YYYY-MM-DD`; sin fecha toma las de la obra. */
  inicio: string | null;
  fin: string | null;
  /** Acumulado de cada semana (1-16); `null` = sin dato. */
  acumulados: readonly (number | null)[];
}

/**
 * T-D1: arma la entrada del motor con una partida por actividad. El peso de la actividad es el `monto` de su única subpartida, así que el
 * motor la promedia como al resto de las obras y la Curva S, el portafolio y Gerencia siguen leyendo el mismo resultado.
 */
export function partidasDesdeActividades(actividades: readonly FilaActividadObra[], inicioObra: string, finObra: string): PartidaEntrada[] {
  return [...actividades]
    .sort((a, b) => a.orden - b.orden || a.id - b.id)
    .map((a, i) => {
      const item = String(i + 1).padStart(2, '0');
      return {
        item,
        nombre: a.nombre,
        tipo: 'CONTRACTUAL',
        subpartidas: [
          {
            item: `${item}.01`,
            nombre: a.nombre,
            tipo: 'CONTRACTUAL',
            inicio: a.inicio ?? inicioObra,
            fin: a.fin ?? finObra,
            metas: null,
            avance: acumuladoASemanal(a.acumulados.slice(0, SEMANAS_AVANCE)),
            monto: a.peso,
          },
        ],
      };
    });
}
