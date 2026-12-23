// Lee "PARA META TAMBO MARIATEGUI & BUCAREST - SJL.xlsx" y deja dos archivos de datos (sin tocar la base):
//   tambo-mariategui-sjl.datos.json       → itemizado del CONTRATO (precio Base) para cargar-ppto-itemizado.js
//   tambo-mariategui-sjl-meta.datos.json  → líneas del META (P.U PROVEEDOR) para cargar-meta-ppto.js
// Celdas combinadas (varias descripciones con UNA cantidad y UN precio): la primera lleva el valor, las demás van en 0.
//   node scripts/extraer-tambo-mariategui-sjl.js "<archivo.xlsx>"
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const ExcelJS = createRequire(import.meta.url)('exceljs');
const archivo = process.argv[2];
if (!archivo) throw new Error('Uso: node scripts/extraer-tambo-mariategui-sjl.js "<archivo.xlsx>"');
const aqui = path.dirname(fileURLToPath(import.meta.url));
const val = (c) => {
  const x = c.value;
  if (x && typeof x === 'object') return x.richText ? x.richText.map((r) => r.text).join('') : 'result' in x ? x.result : (x.text ?? null);
  return x;
};
const esEsclava = (c) => c.isMerged && c.master.address !== c.address;
const num = (x) => (Number.isFinite(Number(x)) ? Number(x) : 0);
const texto = (x) => String(x ?? '').trim().replace(/\s+/g, ' ');

const wb = new ExcelJS.Workbook();
await wb.xlsx.readFile(archivo);

// ---- CONTRATO ----
const FASES = [
  { hoja: 'Implementación Tambo - Contrato', IdpptoFase: '8874bd1f', nombre: 'IMPLEMENTACIÓN' },
  { hoja: 'Obra gruesa Tambo - Contrato', IdpptoFase: '33eaafb0', nombre: 'OBRA GRUESA' },
];
const fases = FASES.map((f) => {
  const ws = wb.getWorksheet(f.hoja);
  if (!ws) throw new Error(`No existe la hoja «${f.hoja}»`);
  const secciones = [];
  let sec = null;
  for (let i = 2; i <= 2000; i++) {
    const row = ws.getRow(i);
    const desc = texto(val(row.getCell(2)));
    if (!desc) { if (i > 60 && !texto(val(row.getCell(1)))) { let vacias = 0; for (let j = i; j < i + 6; j++) if (!texto(val(ws.getRow(j).getCell(2)))) vacias++; if (vacias === 6) break; } continue; }
    const item = val(row.getCell(1));
    const um = texto(val(row.getCell(3)));
    if (!um) {
      if (Number.isInteger(Number(item)) && item !== '' && item != null) { sec = { nombre: desc, fila: i, items: [] }; secciones.push(sec); }
      continue; // título o subtítulo
    }
    if (!sec) continue;
    const c = row.getCell(4);
    const e = esEsclava(c);
    let cantidad = e ? 0 : num(val(c));
    let precio = e ? 0 : num(val(row.getCell(5)));
    // fila con cantidad y precio cambiados en el Excel (p. ej. glb con cantidad 750 y precio 1): el total es el mismo, se corrige
    if (cantidad > 1 && precio === 1 && /^(glb|und?)$/i.test(um)) [cantidad, precio] = [precio, cantidad];
    sec.items.push({ fila: i, item: Number(item).toFixed(2), descripcion: desc, um, cantidad, precio });
  }
  return { IdpptoFase: f.IdpptoFase, nombre: f.nombre, hoja: f.hoja, secciones };
});
const total = fases.reduce((a, f) => a + f.secciones.reduce((b, s) => b + s.items.reduce((c, it) => c + it.cantidad * it.precio, 0), 0), 0);
fs.writeFileSync(path.join(aqui, 'tambo-mariategui-sjl.datos.json'), JSON.stringify({ plantilla: { id: 'TAMBO-MARIATEGUI-SJL', nombre: 'TAMBO MARIATEGUI & BUCAREST - SJL', descripcion: 'Itemizado contrato' }, fases }, null, 1));
console.log('Contrato:', fases.map((f) => `${f.nombre} ${f.secciones.length} partidas / ${f.secciones.reduce((a, s) => a + s.items.length, 0)} líneas`).join(' · '), '· costo directo', total.toFixed(2));

// ---- META ----
const metas = [];
for (const [hoja, nombre] of [['Implementacion (META)', 'IMPLEMENTACION'], ['Obra gruesa (META)', 'OBRA GRUESA']]) {
  const ws = wb.getWorksheet(hoja);
  if (!ws) throw new Error(`No existe la hoja «${hoja}»`);
  let vacias = 0;
  for (let i = 2; i <= 2000 && vacias < 8; i++) {
    const row = ws.getRow(i);
    const desc = texto(val(row.getCell(4)));
    if (!desc) { vacias++; continue; }
    vacias = 0;
    const um = texto(val(row.getCell(5)));
    if (!um) continue;
    const cant = row.getCell(6);
    const pu = row.getCell(9);
    const e = esEsclava(pu) || esEsclava(cant);
    metas.push({ hoja: nombre, fila: i, item: Number(val(row.getCell(1))).toFixed(2), categoria: texto(val(row.getCell(2))) || null, desc, um, cantidad: e ? 0 : num(val(cant)), base: e ? 0 : num(val(row.getCell(7))), pu: e ? 0 : num(val(pu)), total: 0 });
  }
}
fs.writeFileSync(path.join(aqui, 'tambo-mariategui-sjl-meta.datos.json'), JSON.stringify(metas, null, 1));
console.log('Meta:', metas.length, 'líneas · Σ cantidad×P.U proveedor', metas.reduce((a, m) => a + m.cantidad * m.pu, 0).toFixed(2));
