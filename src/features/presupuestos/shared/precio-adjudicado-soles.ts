import type { AlmacenSql } from '../../almacen/shared/almacen-sql.js';
import { hoyLima } from '../../operaciones-obra/shared/obra-shared.js';
import { preciosOferta } from '../../requerimientos/shared/precios-oferta.js';
import { claveMoneda, tcVigente } from '../../tesoreria/shared/tipo-cambio.js';
import { esSoles } from '../../tesoreria/shared/tributos.js';

/** La línea de la cotización ganadora de un ítem, tal como se guardó. */
export interface OfertaGanadora {
  precio: number;
  moneda_id: string;
  simbolo: string | null;
  incluye_igv: boolean | null;
  afecto_igv: boolean | null;
  /** Fecha de la cotización: de ella sale el tipo de cambio. */
  fecha: string | null;
}

/**
 * Precio unitario adjudicado **sin IGV y en soles**. Una oferta en otra moneda se convierte con el tipo de cambio de venta de
 * la fecha de la cotización (o el último anterior); `null` si nunca se registró uno.
 */
export async function precioAdjudicadoEnSoles(sql: AlmacenSql, o: OfertaGanadora): Promise<number | null> {
  const sin = preciosOferta(o.precio, o.incluye_igv ?? false, o.afecto_igv ?? true).sin;
  if (esSoles(o.moneda_id, o.simbolo)) return sin;
  const tc = await tcVigente(sql, claveMoneda(o.moneda_id, o.simbolo), o.fecha ?? hoyLima());
  return tc ? sin * Number(tc.venta) : null;
}
