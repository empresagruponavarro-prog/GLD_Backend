/**
 * Reparto de la bolsa del mes entre las obras (plan 18, RN-05 a RN-09). Puro: sin Nest ni BD.
 *
 * Cada gasto se reparte por **objetivo acumulado** en céntimos, de modo que las partes suman exactamente el gasto. Las obras
 * se ordenan por id, así el resultado es siempre el mismo. Un gasto por persona (planilla del jefe, coordinador o residente) va solo
 * a las obras donde esa persona figura; si no figura en ninguna, se trata como gasto común.
 */

export type FormaGasto = 'COMUN' | 'PERSONA';

export interface GastoARepartir {
  idRubro: number;
  forma: FormaGasto;
  /** Beneficiario del documento (`documentosOrigen.id_anexo`); solo importa en los gastos por persona. */
  idAnexo: number | null;
  /** Soles, sin IGV. */
  monto: number;
}

export interface ObraReceptora {
  idCentroCosto: number;
  /** Peso del mes (`peso-obra.ts`); 0 = no recibe. */
  peso: number;
  /** Anexos de las personas que figuran en la obra (jefe de proyectos, coordinador, residente). */
  personas: readonly number[];
}

export interface Asignacion {
  idCentroCosto: number;
  idRubro: number;
  idAnexo: number | null;
  /** Fracción del gasto que recibe la obra (0–1, 6 decimales). */
  peso: number;
  monto: number;
}

export interface ResultadoReparto {
  asignaciones: Asignacion[];
  /** Gastos que no se pudieron repartir porque ninguna obra recibe en el mes. */
  sinReceptor: GastoARepartir[];
  /** Gastos por persona que no figuran en ninguna obra y se repartieron como comunes. */
  personasSinObra: GastoARepartir[];
  /** Suma repartida, en soles. */
  repartido: number;
}

const aC = (n: number): number => Math.round((n + Number.EPSILON) * 100);

/** Reparte `centimos` entre los pesos por objetivo acumulado; las partes suman exactamente `centimos`. */
export function repartirCentimos(centimos: number, pesos: readonly number[]): number[] {
  const total = pesos.reduce((a, p) => a + p, 0);
  if (total <= 0) return pesos.map(() => 0);
  let acumuladoPeso = 0;
  let entregado = 0;
  return pesos.map((p, i) => {
    acumuladoPeso += p;
    const objetivo = i === pesos.length - 1 ? centimos : Math.round((centimos * acumuladoPeso) / total);
    const parte = objetivo - entregado;
    entregado = objetivo;
    return parte;
  });
}

export function repartir(gastos: readonly GastoARepartir[], obras: readonly ObraReceptora[]): ResultadoReparto {
  const receptoras = obras.filter((o) => o.peso > 0).sort((a, b) => a.idCentroCosto - b.idCentroCosto);
  const acumulado = new Map<string, { a: Asignacion; centimos: number; peso: number }>();
  const sinReceptor: GastoARepartir[] = [];
  const personasSinObra: GastoARepartir[] = [];
  let repartidoC = 0;

  for (const g of gastos) {
    const c = aC(g.monto);
    if (c === 0) continue;
    let destino = receptoras;
    if (g.forma === 'PERSONA' && g.idAnexo !== null) {
      const deLaPersona = receptoras.filter((o) => o.personas.includes(g.idAnexo as number));
      if (deLaPersona.length > 0) destino = deLaPersona;
      else personasSinObra.push(g);
    } else if (g.forma === 'PERSONA') personasSinObra.push(g);
    if (destino.length === 0) {
      sinReceptor.push(g);
      continue;
    }
    const pesos = destino.map((o) => o.peso);
    const total = pesos.reduce((a, p) => a + p, 0);
    const partes = repartirCentimos(c, pesos);
    destino.forEach((o, i) => {
      const clave = `${o.idCentroCosto}|${g.idRubro}|${g.idAnexo ?? ''}`;
      const previo = acumulado.get(clave);
      const fraccion = pesos[i] / total;
      if (previo) {
        previo.centimos += partes[i];
        previo.peso += fraccion * c;
      } else acumulado.set(clave, { a: { idCentroCosto: o.idCentroCosto, idRubro: g.idRubro, idAnexo: g.idAnexo, peso: 0, monto: 0 }, centimos: partes[i], peso: fraccion * c });
    });
    repartidoC += c;
  }

  const asignaciones = [...acumulado.values()]
    .map(({ a, centimos, peso }) => ({ ...a, monto: centimos / 100, peso: 0, _p: peso }))
    .sort((x, y) => x.idCentroCosto - y.idCentroCosto || x.idRubro - y.idRubro || (x.idAnexo ?? 0) - (y.idAnexo ?? 0));
  // El peso guardado es la fracción del gasto del rubro que recibe la obra (referencia; el monto es lo que manda).
  const totalPorClave = new Map<string, number>();
  for (const x of asignaciones) {
    const k = `${x.idRubro}|${x.idAnexo ?? ''}`;
    totalPorClave.set(k, (totalPorClave.get(k) ?? 0) + x.monto);
  }
  return {
    asignaciones: asignaciones.map(({ _p, ...x }) => {
      const t = totalPorClave.get(`${x.idRubro}|${x.idAnexo ?? ''}`) ?? 0;
      return { ...x, peso: t === 0 ? 0 : Math.round((x.monto / t) * 1_000_000) / 1_000_000 };
    }),
    sinReceptor,
    personasSinObra,
    repartido: repartidoC / 100,
  };
}
