import type { Celda, Hoja } from '../importacion/excel-proyecto.js';
import { combinarEstados, convertirEstadoExcel, normalizarTexto, type EstadoLeido } from './plazos.js';

/**
 * Lectura de «LISTA DE DOCUMENTOS.xlsx» (plan 20, F7, RN-67): una hoja por cliente (TAMBO, ARUMA, MASS) con una fila por obra y una columna por
 * documento. Es **pura** (recibe la grilla ya leída): no toca la base ni los archivos. Lo que no se reconoce se lista y no se inventa.
 */

export type ListaExcel = 'TAMBO' | 'ARUMA' | 'MASS';

/** Las columnas del Excel que alimentan a cada documento de la lista (la etiqueta es «encabezado | subencabezado», sin tildes y en mayúsculas). */
const COLUMNAS: Record<ListaExcel, Record<string, RegExp[]>> = {
  TAMBO: {
    EXP_ELECTRICO: [/^EXP\. ?ELECTRICO \| (DIGITAL|FISICO)/],
    EXP_F1: [/^TAMBO \| ESTADO/],
    INDECI: [/^INDECI/],
    INFORME_F1: [/^INFORME F1/],
    DOSSIER_FISICO: [/^DOSSIER \| PREENTREGA/],
    DOSSIER_DIGITAL: [/^DOSSIER DIGITAL/],
  },
  ARUMA: {
    PLANOS: [/^PLANOS \| (ARQUITECTURA|SEGURIDAD|ELECTRICA|SANITARIA)/],
    ESTADO_ACTUAL: [/^INFORME ESTADO/],
    INDECI: [/^INDECI/],
    DOSSIER_DIGITAL: [/^DOSSIER DIGITAL/],
    DOSSIER_FISICO: [/^DOSSIER FISICO/],
  },
  MASS: {
    PLANOS: [/^PLANOS \| (ARQUITECTURA|SEGURIDAD|ELECTRICA|SANITARIA)/],
    INDECI: [/^INDECI/],
    DOSSIER_FISICO: [/\| DOSSIER$/],
  },
};

export interface NoReconocido {
  codigo: string;
  texto: string;
}

export interface FilaObraExcel {
  /** Número de fila del Excel (desde 1). */
  fila: number;
  obra: string;
  documentos: Record<string, EstadoLeido>;
  noReconocidos: NoReconocido[];
}

export interface HojaDocumentos {
  lista: ListaExcel;
  hoja: string;
  obras: FilaObraExcel[];
  /** Documentos de la lista para los que la hoja trae al menos una columna. */
  documentosConColumna: string[];
}

const texto = (c: Celda | undefined | null): string => (c && c.v !== null && c.v !== undefined ? String(c.v) : '');

/** La fila de títulos: la que trae «EST.» en la primera columna. */
function filaDeTitulos(h: Hoja): number {
  return h.rows.findIndex((r) => normalizarTexto(texto(r?.[0])) === 'EST.');
}

/** `encabezado | subencabezado` de cada columna; el encabezado combinado (celdas unidas) se repite hacia la derecha mientras no haya otro. */
function etiquetasDeColumnas(h: Hoja, filaTop: number): string[] {
  const top = h.rows[filaTop] ?? [];
  const sub = h.rows[filaTop + 1] ?? [];
  const columnas = Math.max(top.length, sub.length);
  const salida: string[] = [];
  let ultimo = '';
  for (let c = 0; c < columnas; c++) {
    const t = normalizarTexto(texto(top[c]));
    if (t) ultimo = t;
    salida[c] = `${t || ultimo} | ${normalizarTexto(texto(sub[c]))}`;
  }
  return salida;
}

export function interpretarHojaDocumentos(h: Hoja, lista: ListaExcel): HojaDocumentos | null {
  const filaTop = filaDeTitulos(h);
  if (filaTop < 0) return null;
  const etiquetas = etiquetasDeColumnas(h, filaTop);
  const reglas = COLUMNAS[lista];
  const columnasDe = new Map<string, number[]>();
  for (const [codigo, patrones] of Object.entries(reglas)) {
    const cols = etiquetas.flatMap((e, i) => (patrones.some((p) => p.test(e)) ? [i] : []));
    if (cols.length > 0) columnasDe.set(codigo, cols);
  }

  const obras: FilaObraExcel[] = [];
  for (let r = filaTop + 2; r < h.rows.length; r++) {
    const row = h.rows[r];
    const nombre = texto(row?.[2]).trim();
    if (!row || !nombre) continue;
    const documentos: Record<string, EstadoLeido> = {};
    const noReconocidos: NoReconocido[] = [];
    for (const [codigo, cols] of columnasDe) {
      const leidos: EstadoLeido[] = [];
      for (const c of cols) {
        const celda = row[c];
        const t = texto(celda);
        const e = convertirEstadoExcel(t);
        if (e) leidos.push(e);
        else noReconocidos.push({ codigo, texto: t.trim() });
      }
      const combinado = combinarEstados(leidos);
      if (combinado) documentos[codigo] = combinado;
    }
    obras.push({ fila: r + 1, obra: nombre, documentos, noReconocidos });
  }
  return { lista, hoja: h.name, obras, documentosConColumna: [...columnasDe.keys()] };
}

/** Las hojas TAMBO, ARUMA y MASS del libro, en ese orden; las demás (RESTRICCIONES, DANIELA…) no son listas de un cliente. */
export function interpretarLibroDocumentos(hojas: readonly Hoja[]): HojaDocumentos[] {
  const salida: HojaDocumentos[] = [];
  for (const lista of ['TAMBO', 'ARUMA', 'MASS'] as const) {
    const h = hojas.find((x) => normalizarTexto(x.name) === lista);
    const r = h ? interpretarHojaDocumentos(h, lista) : null;
    if (r) salida.push(r);
  }
  return salida;
}

/** Para comparar el nombre de una obra del Excel con el del centro de costos: sin tildes, signos ni espacios repetidos. */
export function claveDeObra(nombre: string): string {
  return normalizarTexto(nombre).replace(/[^A-Z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
}
