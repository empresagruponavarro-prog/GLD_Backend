/**
 * Ofertas sobre el Meta (plan 14, RC-11 y RC-12; reemplaza la regla de 1 o 3 cotizaciones). Proponer una oferta que supera el Meta del
 * paquete se permite siempre, aunque haya una sola cotización, pero exige la justificación. La propuesta queda marcada en su comentario
 * con el número de cotizaciones que había, y esa marca viaja a los ítems al confirmar. Puro: la lectura de la BD está en
 * `motivo-sobre-meta.ts`.
 */

const EPS = 0.005;

const aCentimos = (n: number): number => Math.round((n + Number.EPSILON) * 100);

/** Convierte el Meta del paquete (sin IGV) a Meta con IGV al céntimo, con la misma regla del resumen de paquetes. */
export function metaConIgv(metaSinIgv: number, igvPct: number): number {
  return Math.round((aCentimos(metaSinIgv) * (100 + igvPct)) / 100) / 100;
}

/** Total final de la oferta (con IGV si está afecta y no lo traía incluido) para compararla contra el Meta con IGV. */
export function totalOfertaConIgv(totalCotizado: number, incluyeIgv: boolean, afectoIgv: boolean, igvPct: number): number {
  if (!afectoIgv || incluyeIgv) return aCentimos(totalCotizado) / 100;
  return metaConIgv(totalCotizado, igvPct);
}

/** Marcas que puede traer un comentario (la última es la de la regla anterior). */
const MARCAS_PREVIAS = /^(\[(SOBRE EL META|SIN TIPO DE CAMBIO|SIN 3 COTIZACIONES)[^\]]*\]\s*)+/i;

/** `ofertaSoles` = `null` si está en otra moneda y no hay tipo de cambio: no se puede comparar y se trata como si lo superara. */
export function superaElMeta(ofertaSoles: number | null, meta: number): boolean {
  return ofertaSoles === null || ofertaSoles > meta + EPS;
}

export function marcaSobreMeta(cotizaciones: number, comparable: boolean): string {
  const motivo = comparable ? 'SOBRE EL META' : 'SIN TIPO DE CAMBIO';
  return `[${motivo} · ${cotizaciones} ${cotizaciones === 1 ? 'COTIZACIÓN' : 'COTIZACIONES'}]`;
}

/** El texto que escribió la persona, sin las marcas que pudiera traer de una propuesta anterior. */
export function motivoSinMarca(motivo: string | null | undefined): string {
  return (motivo ?? '').trim().replace(MARCAS_PREVIAS, '').trim();
}

/** Comentario que se guarda con la propuesta: la marca (si la oferta supera el Meta) y el motivo; `null` si no hay nada que guardar. */
export function comentarioDePropuesta(motivo: string | null | undefined, marca: string | null): string | null {
  const texto = motivoSinMarca(motivo);
  if (marca === null) return texto === '' ? null : texto;
  return `${marca} ${texto}`.trim();
}
