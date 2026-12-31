/**
 * Resultado operativo de una obra: Meta frente a adjudicado, por paquete (plan 18, RN-12 y RN-13; hoja D 4). Puro: sin Nest ni BD.
 *
 * Por paquete:
 *  - **adjudicado base** = órdenes nacidas de la adjudicación de Procura (incluidas las internas) de los presupuestos que no son adicionales;
 *  - **adicionales** = las demás órdenes del paquete (registro directo, FUR manual) y todas las de un presupuesto adicional;
 *  - los **gastos de caja chica** cargados al paquete (plan 23) suman a los adicionales, pero no lo dan por adjudicado;
 *  - **adicional del cliente** = Meta de los presupuestos Adicionales aprobados que caen en el paquete (los de la misma categoría);
 *  - **margen base** = Meta − adjudicado base;
 *  - **margen considerado** = (Meta + adicional del cliente) − (adjudicado base + adicionales).
 * El semáforo usa el margen considerado sobre el Meta. Todo en soles y sin IGV; las sumas van en céntimos enteros.
 */

export type ModalidadPaquete = 'COTIZA' | 'PERSONAL_PROPIO' | 'OTRA_AREA' | 'ENVIOS';

/** `SIN_ADJUDICAR`: todavía no hay orden de la adjudicación y tampoco descuentos. */
export type Semaforo = 'AHORRO' | 'EN_META' | 'SOBRECOSTO' | 'DESCONTADO' | 'SIN_ADJUDICAR';

export interface PaqueteEntrada {
  id: number;
  codigo: string;
  nombre: string;
  orden: number;
  idCategoria: number | null;
  modalidad: ModalidadPaquete;
  /** Paquete de un presupuesto Adicional aprobado. */
  adicional: boolean;
  /** Costo Meta de sus ítems. */
  meta: number;
}

export interface OrdenEntrada {
  idPaquete: number;
  /** Nació de la adjudicación de Procura o es una orden interna. */
  base: boolean;
  /** Soles, sin IGV. */
  monto: number;
  proveedor: string | null;
  /** Avance del contratista (0–100) de su última valorización aprobada; `null` si no tiene contrato o valorización. */
  avance: number | null;
  /** Es un gasto de caja chica, no una orden. */
  gastoCaja?: boolean;
}

export interface DescuentoEntrada {
  idPaquete: number;
  /** Soles, sin IGV; positivo. */
  monto: number;
}

export interface UmbralesSemaforo {
  /** % del Meta desde el que el margen es ahorro. */
  ahorroPct: number;
  /** % del Meta desde el que se está en la meta (por debajo es sobrecosto). */
  enMetaPct: number;
}

export interface FilaOperativa {
  id_paquete: number;
  codigo: string;
  paquete: string;
  modalidad: ModalidadPaquete;
  /** Cuando el paquete solo existe en un presupuesto adicional que no coincide con ningún paquete del principal. */
  solo_adicional: boolean;
  contratistas: string[];
  meta: number;
  adjudicado_base: number;
  adicionales: number;
  adicional_cliente: number;
  adjudicado_total: number;
  margen_base: number | null;
  margen_base_pct: number | null;
  margen_considerado: number | null;
  margen_considerado_pct: number | null;
  /** Descontado a los contratistas (deductivos) en el paquete. */
  descontado: number;
  /** Avance del contratista, promedio ponderado por monto de las órdenes con valorización. */
  avance: number | null;
  semaforo: Semaforo;
}

export interface TotalesOperativos {
  meta: number;
  adjudicado_base: number;
  adicionales: number;
  adicional_cliente: number;
  adjudicado_total: number;
  margen_base: number;
  margen_considerado: number;
  margen_considerado_pct: number | null;
  descontado: number;
  /** Paquetes sin adjudicar: su Meta todavía no tiene costo. */
  meta_sin_adjudicar: number;
  semaforo: Semaforo;
}

export interface ResultadoOperativo {
  filas: FilaOperativa[];
  totales: TotalesOperativos;
}

const aC = (n: number): number => Math.round((n + Number.EPSILON) * 100);
const dC = (c: number): number => c / 100;
const pct = (c: number, base: number): number | null => (base === 0 ? null : Math.round((c / base) * 10000) / 100);

/** Semáforo de un margen considerado (en céntimos) sobre el Meta (RN-13). */
export function semaforoDe(margenC: number, metaC: number, u: UmbralesSemaforo): Exclude<Semaforo, 'DESCONTADO' | 'SIN_ADJUDICAR'> {
  const p = pct(margenC, metaC);
  if (p === null) return margenC > 0 ? 'AHORRO' : margenC < 0 ? 'SOBRECOSTO' : 'EN_META';
  if (p >= u.ahorroPct) return 'AHORRO';
  if (p >= u.enMetaPct) return 'EN_META';
  return 'SOBRECOSTO';
}

export function calcularResultadoOperativo(
  paquetes: readonly PaqueteEntrada[],
  ordenes: readonly OrdenEntrada[],
  descuentos: readonly DescuentoEntrada[],
  u: UmbralesSemaforo,
): ResultadoOperativo {
  // Fila de cada paquete: los de un presupuesto adicional se suman al paquete del principal con la misma categoría.
  const principales = paquetes.filter((p) => !p.adicional).sort((a, b) => a.orden - b.orden || a.id - b.id);
  const filaDe = new Map<number, number>(); // id del paquete → id del paquete que da la fila
  const soloAdicional = new Set<number>();
  for (const p of principales) filaDe.set(p.id, p.id);
  for (const p of paquetes.filter((x) => x.adicional).sort((a, b) => a.orden - b.orden || a.id - b.id)) {
    const destino = p.idCategoria === null ? undefined : principales.find((x) => x.idCategoria === p.idCategoria);
    if (destino) filaDe.set(p.id, destino.id);
    else {
      filaDe.set(p.id, p.id);
      soloAdicional.add(p.id);
    }
  }
  const cabeceras = [...principales, ...paquetes.filter((p) => p.adicional && soloAdicional.has(p.id))];

  const filas: FilaOperativa[] = cabeceras.map((cab) => {
    const propios = paquetes.filter((p) => filaDe.get(p.id) === cab.id);
    const idsPaquete = new Set(propios.map((p) => p.id));
    const delAdicional = new Set(propios.filter((p) => p.adicional).map((p) => p.id));

    const metaC = soloAdicional.has(cab.id) ? 0 : aC(cab.meta);
    const adicionalClienteC = propios.filter((p) => p.adicional).reduce((a, p) => a + aC(p.meta), 0);

    let baseC = 0;
    let adicionalesC = 0;
    let ponderado = 0;
    let pesoAvance = 0;
    let conOrden = false;
    const contratistas: string[] = [];
    for (const o of ordenes.filter((x) => idsPaquete.has(x.idPaquete))) {
      const c = aC(o.monto);
      if (o.base && !delAdicional.has(o.idPaquete)) baseC += c;
      else adicionalesC += c;
      if (!o.gastoCaja && c > 0) conOrden = true;
      if (o.proveedor && !contratistas.includes(o.proveedor)) contratistas.push(o.proveedor);
      if (o.avance !== null && c > 0) {
        ponderado += o.avance * c;
        pesoAvance += c;
      }
    }
    const descontadoC = descuentos.filter((d) => idsPaquete.has(d.idPaquete)).reduce((a, d) => a + aC(d.monto), 0);

    const adjudicado = conOrden;
    const sinBase = baseC === 0;
    const margenBaseC = sinBase ? null : metaC - baseC;
    const margenConsideradoC = adjudicado ? metaC + adicionalClienteC - (baseC + adicionalesC) : null;
    const metaConsiderada = metaC + adicionalClienteC;
    const semaforo: Semaforo =
      sinBase && descontadoC > 0
        ? 'DESCONTADO'
        : margenConsideradoC === null
          ? 'SIN_ADJUDICAR'
          : semaforoDe(margenConsideradoC, metaC > 0 ? metaC : metaConsiderada, u);

    return {
      id_paquete: cab.id,
      codigo: cab.codigo,
      paquete: cab.nombre,
      modalidad: cab.modalidad,
      solo_adicional: soloAdicional.has(cab.id),
      contratistas,
      meta: dC(metaC),
      adjudicado_base: dC(baseC),
      adicionales: dC(adicionalesC),
      adicional_cliente: dC(adicionalClienteC),
      adjudicado_total: dC(baseC + adicionalesC),
      margen_base: margenBaseC === null ? null : dC(margenBaseC),
      margen_base_pct: margenBaseC === null ? null : pct(margenBaseC, metaC),
      margen_considerado: margenConsideradoC === null ? null : dC(margenConsideradoC),
      margen_considerado_pct: margenConsideradoC === null ? null : pct(margenConsideradoC, metaC > 0 ? metaC : metaConsiderada),
      descontado: dC(descontadoC),
      avance: pesoAvance > 0 ? Math.round((ponderado / pesoAvance) * 100) / 100 : null,
      semaforo,
    };
  });

  // Totales: solo cuentan como adjudicados los paquetes con costo; el Meta de los demás se informa aparte.
  const suma = (f: (x: FilaOperativa) => number): number => filas.reduce((a, x) => a + aC(f(x)), 0);
  const conCosto = filas.filter((f) => f.margen_considerado !== null);
  const metaTotalC = suma((f) => f.meta);
  const metaAdjudicadaC = conCosto.reduce((a, f) => a + aC(f.meta), 0);
  const adicionalClienteC = suma((f) => f.adicional_cliente);
  const baseC = suma((f) => f.adjudicado_base);
  const adicionalesC = suma((f) => f.adicionales);
  const consideradoC = conCosto.reduce((a, f) => a + aC(f.meta) + aC(f.adicional_cliente) - aC(f.adjudicado_total), 0);
  const margenBaseC = conCosto.reduce((a, f) => a + aC(f.meta) - aC(f.adjudicado_base), 0);

  return {
    filas,
    totales: {
      meta: dC(metaTotalC),
      adjudicado_base: dC(baseC),
      adicionales: dC(adicionalesC),
      adicional_cliente: dC(adicionalClienteC),
      adjudicado_total: dC(baseC + adicionalesC),
      margen_base: dC(margenBaseC),
      margen_considerado: dC(consideradoC),
      margen_considerado_pct: pct(consideradoC, metaAdjudicadaC),
      descontado: dC(suma((f) => f.descontado)),
      meta_sin_adjudicar: dC(metaTotalC - metaAdjudicadaC),
      semaforo: conCosto.length === 0 ? 'SIN_ADJUDICAR' : semaforoDe(consideradoC, metaAdjudicadaC, u),
    },
  };
}
