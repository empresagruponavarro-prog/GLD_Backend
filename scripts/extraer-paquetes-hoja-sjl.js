// Lee las hojas por categoría de "05. MARIATEGUI BUCAREST SJL.xlsx" (el resumen del proveedor) y guarda qué partida va en qué paquete.
//   node scripts/extraer-paquetes-hoja-sjl.js "<archivo.xlsx>"  → tambo-mariategui-sjl-paquetes.datos.json
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
const ExcelJS = createRequire(import.meta.url)('exceljs');
const archivo = process.argv[2];
if (!archivo) throw new Error('Uso: node scripts/extraer-paquetes-hoja-sjl.js "<archivo.xlsx>"');
const val = (c) => { const x = c.value; if (x && typeof x === 'object') return x.richText ? x.richText.map((r) => r.text).join('') : 'result' in x ? x.result : (x.text ?? null); return x; };
const wb = new ExcelJS.Workbook();
await wb.xlsx.readFile(archivo);
const cuadro = wb.getWorksheet('CUADRO');
const hojas = [];
cuadro.eachRow((r, n) => { if (n >= 5) { const nombre = String(val(r.getCell(2)) ?? '').trim(); if (nombre && !/^total/i.test(nombre)) hojas.push(nombre); } });
const out = [];
for (const ws of wb.worksheets) {
  if (ws.name === 'CUADRO') continue;
  ws.eachRow((r, n) => {
    if (n === 1) return;
    const desc = String(val(r.getCell(3)) ?? '').trim();
    const cat = val(r.getCell(2));
    if (!desc || !cat) return;
    out.push({ paquete: ws.name.trim(), item: val(r.getCell(1)), categoria: String(cat), desc, cantidad: Number(val(r.getCell(5))) || 0, pu: Number(val(r.getCell(6))) || 0 });
  });
}
const aqui = path.dirname(fileURLToPath(import.meta.url));
fs.writeFileSync(path.join(aqui, 'tambo-mariategui-sjl-paquetes.datos.json'), JSON.stringify({ orden: hojas, lineas: out }, null, 1));
const por = {}; for (const l of out) por[l.paquete] = (por[l.paquete] ?? 0) + l.cantidad * l.pu;
console.log('Orden del cuadro:', hojas.join(' | '));
console.table(Object.entries(por).map(([k, v]) => ({ hoja: k, lineas: out.filter((l) => l.paquete === k).length, total: v.toFixed(2) })));
