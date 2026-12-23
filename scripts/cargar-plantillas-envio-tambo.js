// Carga las 3 plantillas de FUR (envíos) de TIENDAS TAMBO desde "ACTIVOS TAMBO PARA COMPRA .xlsx" — una transacción.
//   Envío 1 (check list de inicio de obra)  ← hoja «ACTIVOS INICIO DE OBRA»  (cantidad de la hoja)
//   Envío 2 (materiales de la tienda)        ← hoja «PRIMER ENVIO»            (cantidad = PROMEDIO X TIENDA de «STOCK 1ER ENVIO»)
//   Envío 3 (activos y acabados)             ← hoja «SEGUNDO ENVIO»           (cantidad = PROMEDIO X TIENDA de «STOCK 2do ENVIO»)
// - Los productos que no existen en el catálogo se crean (TAM-nnnn, PRODUCTO / CONSUMIBLE) en la categoría del grupo.
// - Si ya hay una plantilla de ese cliente y envío, NO se toca nada (se detiene).
//
//   node scripts/cargar-plantillas-envio-tambo.js "<archivo.xlsx>"            → simulación (revierte)
//   node scripts/cargar-plantillas-envio-tambo.js "<archivo.xlsx>" --aplicar
import 'dotenv/config';
import { createRequire } from 'node:module';
import pg from 'pg';

const require = createRequire(import.meta.url);
const ExcelJS = require('exceljs');
const APLICAR = process.argv.includes('--aplicar');
const archivo = process.argv.slice(2).find((a) => !a.startsWith('--'));
if (!archivo) throw new Error('Uso: node scripts/cargar-plantillas-envio-tambo.js "<archivo.xlsx>" [--aplicar]');

const norm = (t) => String(t ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/[^A-Z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
const val = (c) => {
  const x = c.value;
  if (x && typeof x === 'object') {
    if (x.richText) return x.richText.map((r) => r.text).join('');
    if ('result' in x) return x.result;
    return x.text ?? null;
  }
  return x;
};
const wb = new ExcelJS.Workbook();
await wb.xlsx.readFile(archivo);
const leer = (hoja, ini, cols) => {
  const w = wb.getWorksheet(hoja);
  if (!w) throw new Error(`No existe la hoja «${hoja}»`);
  const out = [];
  for (let i = ini; i <= Math.min(w.rowCount, 400); i++) {
    const r = w.getRow(i);
    const x = { fila: i };
    for (const [k, n] of Object.entries(cols)) x[k] = val(r.getCell(n));
    const d = x.desc == null ? '' : String(x.desc).replace(/\s+/g, ' ').trim();
    if (d && !/^total/i.test(d)) out.push({ ...x, desc: d });
  }
  return out;
};
const num = (x) => (x === null || x === undefined || x === '' ? null : Number.isFinite(Number(x)) ? Number(x) : null);

// ---- hojas ----
const inicio = leer('ACTIVOS INICIO DE OBRA', 4, { desc: 2, um: 3, cant: 4 }).filter((x) => !/^total/i.test(String(x.desc)));
const primer = leer('PRIMER ENVIO', 13, { grupo: 1, desc: 2, um: 3 });
const stock1 = leer('STOCK 1ER ENVIO', 12, { grupo: 1, desc: 2, prom: 4 });
const segundo = leer('SEGUNDO ENVIO', 9, { grupo: 1, desc: 2, um: 3 });
const stock2 = leer('STOCK 2do ENVIO', 3, { grupo: 1, desc: 2, prom: 3 });
// asociaciones a mano (la descripción cambia entre la hoja de envío y la de stock)
const MANUAL = new Map([
  [norm('TACHOS DE COLORES SEGUN MODELO DE TAMBO PAPELERA BODEGUITA VAIVEN 75 L ECOBASA CASOS ESPECIFICOS ROJO VERDE MARRON'), norm('TACHOS COLORES(ROJO VERDE Y MARRON)')],
]);
// «STOCK 2do ENVIO» trae esta fila con la descripción en blanco (promedio 18, entre PERFILES DE FELPUDO y PERFIL DE SARDINEL)
const FIJOS = new Map([[norm('PERFILES DE COLUMNAS 1.48 CM X UNIDAD'), 18]]);
const promedioDe = (stock, desc) => {
  if (FIJOS.has(norm(desc))) return FIJOS.get(norm(desc));
  const k = MANUAL.get(norm(desc)) ?? norm(desc);
  const f = stock.find((s) => norm(s.desc) === k);
  return f ? num(f.prom) : undefined;
};

const GRUPO = (envio, etiqueta, desc) => {
  const e = norm(etiqueta);
  if (envio === 1) return /^(CASCO|TAPONES|GUANTES|BARBIQUEJO)/.test(norm(desc)) ? 'Check list · EPP' : 'Check list · Equipos y herramientas';
  const mapa = { CLIMATIZACION: 'Climatización', LUMINARIAS: 'Luminarias', SANITARIOS: 'Sanitarios', ACTIVOS: 'Activos', BOTIQUIN: 'Botiquín', CANDADOS: 'Candados', SENALIZACION: 'Señalización', ESPEJOS: 'Espejos', TACHOS: 'Tachos', PERFILES: 'Perfiles', 'TABLEROS ELECTRICOS': 'Tableros eléctricos', ALMACEN: 'Almacén', CONSUMIBLES: 'Consumibles' };
  return mapa[e] ?? 'Otros materiales de la tienda';
};
const PLANTILLAS = [
  { numero: 1, nombre: 'Check list de inicio de obra', lineas: inicio.map((x) => ({ ...x, cantidad: num(x.cant), etiqueta: null })) },
  { numero: 2, nombre: 'Materiales de la tienda', lineas: primer.map((x) => ({ ...x, cantidad: promedioDe(stock1, x.desc) ?? null })) },
  { numero: 3, nombre: 'Activos y acabados', lineas: segundo.map((x) => ({ ...x, cantidad: promedioDe(stock2, x.desc) ?? null })) },
];
const UM = { UND: 'und', UNID: 'und', UN: 'und', PAQUETE: 'PAQUETE', CAJA: 'CAJA', ML: 'ml', M2: 'm2', KG: 'KG', GLB: 'glb', GL: 'GL', RLL: 'RLL' };

const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
await db.query('BEGIN');
try {
  const [cliente] = await q(`select id from anexos where upper("Anexo")='TIENDAS TAMBO S.A.C.' order by id limit 1`);
  if (!cliente) throw new Error('No existe el cliente TIENDAS TAMBO S.A.C.');
  const grupos = new Map((await q('select id, nombre, id_categoria from grupo_envio')).map((g) => [norm(g.nombre), g]));
  const cats = await q('select id, descripcion from categoria');
  const catSeg = cats.find((c) => /^36\./.test(c.descripcion))?.id;
  const catDiv = cats.find((c) => /^24\./.test(c.descripcion))?.id;
  if (!catSeg || !catDiv) throw new Error('No se encontraron las categorías 36 (seguridad) y 24 (suministro diverso)');
  const unidades = new Map((await q('select id, simbolo, descripcion from unidad_medida')).flatMap((u) => [[norm(u.simbolo), u.id], [norm(u.descripcion), u.id]]));
  const productos = new Map();
  for (const p of await q('select id, descripcion from producto where estado order by id')) if (!productos.has(norm(p.descripcion))) productos.set(norm(p.descripcion), p.id);
  let siguiente = Number((await q(`select max(substring(codigo from 5)::int) m from producto where codigo ~ '^TAM-[0-9]+$'`))[0].m ?? 0);

  const resumen = [];
  const avisos = [];
  for (const pl of PLANTILLAS) {
    if ((await q('select 1 from plantilla_fur where id_cliente=$1 and numero_envio=$2', [cliente.id, pl.numero])).length) throw new Error(`Ya existe la plantilla del envío ${pl.numero} para TIENDAS TAMBO. No se toca nada.`);
    const [{ id: idPl }] = await q(`insert into plantilla_fur (id_cliente, numero_envio, nombre, activa, creado_por) values ($1,$2,$3,true,'SISTEMA_CARGA') returning id`, [cliente.id, pl.numero, pl.nombre]);
    const vistos = new Set();
    let n = 0, nuevos = 0, sinCant = 0;
    for (const l of pl.lineas) {
      const clave = norm(l.desc);
      if (vistos.has(clave)) { avisos.push(`Envío ${pl.numero}: «${l.desc}» está repetido (fila ${l.fila}); se omite`); continue; }
      vistos.add(clave);
      const gnombre = GRUPO(pl.numero, l.grupo, l.desc);
      const g = grupos.get(norm(gnombre));
      if (!g) throw new Error(`No existe el grupo de envío «${gnombre}»`);
      let idProd = productos.get(clave);
      if (!idProd) {
        const um = String(l.um ?? 'UND').trim();
        const idUm = unidades.get(norm(UM[norm(um)] ?? um)) ?? unidades.get('UND');
        if (!idUm) throw new Error(`Unidad sin equivalencia «${um}»`);
        const idCat = g.id_categoria ?? (['Check list · EPP', 'Botiquín', 'Señalización'].includes(gnombre) ? catSeg : catDiv);
        [{ id: idProd }] = await q(
          `insert into producto (codigo, descripcion, id_categoria, id_unidad_medida, tipo_producto, clase_inventario) values ($1,$2,$3,$4,'PRODUCTO','CONSUMIBLE') returning id`,
          [`TAM-${String(++siguiente).padStart(4, '0')}`, l.desc.toUpperCase(), idCat, idUm],
        );
        productos.set(clave, idProd);
        nuevos++;
      }
      if (l.cantidad === null || l.cantidad <= 0) { sinCant++; avisos.push(`Envío ${pl.numero}: «${l.desc}» queda sin cantidad`); }
      await db.query(
        `insert into plantilla_fur_detalle (id_plantilla, id_producto, id_grupo, cantidad, retorna, orden) values ($1,$2,$3,$4,$5,$6)`,
        [idPl, idProd, g.id, l.cantidad, gnombre === 'Check list · Equipos y herramientas', n],
      );
      n++;
    }
    resumen.push({ envio: pl.numero, nombre: pl.nombre, lineas: n, productosNuevos: nuevos, sinCantidad: sinCant });
  }
  console.table(resumen);
  if (avisos.length) console.log(avisos.join('\n'));
  await db.query(APLICAR ? 'COMMIT' : 'ROLLBACK');
  console.log(APLICAR ? '\nAPLICADO.' : '\nSIMULACIÓN: se revirtió. Agrega --aplicar.');
} catch (e) {
  await db.query('ROLLBACK').catch(() => {});
  console.error('ERROR:', e.message);
  process.exitCode = 1;
} finally {
  await db.end();
}
