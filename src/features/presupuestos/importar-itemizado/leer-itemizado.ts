import ExcelJS from 'exceljs';

/** Celda con valor; las combinadas indican la fila que tiene el dato, porque `exceljs` lo repite en todas. */
export interface CeldaXl {
  v: string | number;
  formula?: string;
  filaMaestra?: number;
}
export interface FilaXl {
  n: number;
  /** Por número de columna (1 = A). */
  celdas: ReadonlyMap<number, CeldaXl>;
}
export interface HojaXl {
  nombre: string;
  filas: readonly FilaXl[];
}

const COLUMNAS_MAXIMAS = 40;

function valor(v: ExcelJS.CellValue): string | number | null {
  if (v == null || typeof v === 'boolean' || v instanceof Date) return null;
  if (typeof v === 'number' || typeof v === 'string') return v;
  if ('richText' in v) return v.richText.map((t) => t.text).join('');
  if ('formula' in v || 'sharedFormula' in v) return valor(v.result as ExcelJS.CellValue);
  if ('text' in v && typeof v.text === 'string') return v.text;
  return null;
}

/**
 * Lee las hojas de un itemizado. Recorre solo filas con contenido: los archivos reales declaran más de un millón de filas vacías.
 * No usa `operaciones-obra/importacion/leer-libro.ts` porque ese corta en 600 filas y no distingue las celdas combinadas.
 */
export async function leerItemizado(buffer: Buffer): Promise<HojaXl[]> {
  const libro = new ExcelJS.Workbook();
  await libro.xlsx.load(buffer as unknown as ExcelJS.Buffer);
  return libro.worksheets.map((hoja) => {
    const filas: FilaXl[] = [];
    hoja.eachRow({ includeEmpty: false }, (fila, n) => {
      const celdas = new Map<number, CeldaXl>();
      fila.eachCell({ includeEmpty: false }, (celda, col) => {
        if (col > COLUMNAS_MAXIMAS) return;
        if (celda.isMerged && Number(celda.master.row) === n && Number(celda.master.col) !== col) return; // la misma celda, a lo ancho
        const v = valor(celda.value);
        if (v === null || (typeof v === 'string' && !v.trim())) return;
        const maestra = celda.isMerged ? Number(celda.master.row) : n;
        celdas.set(col, { v, ...(celda.formula ? { formula: celda.formula } : {}), ...(maestra === n ? {} : { filaMaestra: maestra }) });
      });
      if (celdas.size > 0) filas.push({ n, celdas });
    });
    return { nombre: hoja.name, filas };
  });
}
