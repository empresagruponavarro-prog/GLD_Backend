/**
 * Qué deshace «Revertir adjudicación» en un paquete y qué lo impide (plan 16, RN-11 a RN-16b). Puro: la carga la hace el handler.
 * Es todo o nada: con un solo impedimento no se toca nada.
 */

export interface DocumentoReversion {
  id: number;
  numero: string;
  clase: string;
  proveedor: string | null;
  /** Importe bruto de la orden, en su moneda. */
  monto: number;
  simbolo: string | null;
  /** Lo que impide anularla, en frases que siguen a «OS-000026: ». */
  impedimentos: string[];
}

export interface FurReversion {
  id: number;
  numero: string;
  estado: string;
  /** Tiene líneas de ítems que no se están revirtiendo (FUR anteriores a Procura). */
  mezcla: boolean;
  documentos: DocumentoReversion[];
}

export interface CotizacionReversion {
  numero: string;
  proveedor: string | null;
  total: number | null;
  simbolo: string | null;
}

export interface EntradaReversion {
  paquete: { id: number; codigo: string; nombre: string };
  /** FUR de adjudicación vigentes de este presupuesto, con sus documentos vigentes. */
  furs: FurReversion[];
  cotizaciones: CotizacionReversion[];
  /** Órdenes registradas de versiones anteriores del presupuesto que cubren ítems del paquete. */
  ordenesAnteriores: string[];
  /** Soles sin IGV. */
  adjudicado: number;
  confirmado: boolean;
  /** Algún ítem tiene proveedor ganador. */
  conGanador: boolean;
}

export interface PlanReversion {
  paquete: { id: number; codigo: string; nombre: string };
  documentos: DocumentoReversion[];
  furs: { id: number; numero: string; estado: string }[];
  cotizaciones: CotizacionReversion[];
  adjudicado: number;
  bloqueos: string[];
  hayAlgo: boolean;
}

export function planReversion(e: EntradaReversion): PlanReversion {
  const bloqueos: string[] = [];
  const documentos: DocumentoReversion[] = [];
  const furs: PlanReversion['furs'] = [];
  for (const f of e.furs) {
    if (f.mezcla) {
      // Anularlo se llevaría ítems de otros paquetes. Sin documentos vigentes ya no retiene nada y se deja como está.
      if (f.documentos.length > 0) {
        bloqueos.push(`${f.numero}: incluye ítems de otros paquetes; anule sus órdenes (${f.documentos.map((d) => d.numero).join(', ')}) en Compromisos de pago`);
      }
      continue;
    }
    furs.push({ id: f.id, numero: f.numero, estado: f.estado });
    for (const d of f.documentos) {
      documentos.push(d);
      bloqueos.push(...d.impedimentos.map((i) => `${d.numero}: ${i}`));
    }
  }
  for (const numero of e.ordenesAnteriores) {
    bloqueos.push(`${numero}: es de una versión anterior del presupuesto y cubre ítems del paquete; anúlela primero en Compromisos de pago`);
  }
  return {
    paquete: e.paquete,
    documentos,
    furs,
    cotizaciones: e.cotizaciones,
    adjudicado: e.adjudicado,
    bloqueos,
    // Lo de una versión anterior no es «algo que revertir» por sí solo: solo impide revertir lo propio.
    hayAlgo: e.cotizaciones.length > 0 || e.confirmado || e.conGanador || e.furs.some((f) => !f.mezcla || f.documentos.length > 0),
  };
}
