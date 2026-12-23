// Agrega a un presupuesto las líneas del META que NO tienen ítem en el presupuesto (el itemizado no las trae), en una subpartida
// "COMPRA DE ACTIVOS (LUMINARIAS, MOTORES)" de la fase OBRA GRUESA.
// - Precio Base = 0 (no están en el contrato: el costo directo y el total del contrato no cambian); precio Meta = P.U PROVEEDOR del META.
// - Usa la misma asociación por descripción que cargar-meta-ppto.js; si se repite, no agrega nada (ya quedan asociadas).
//
//   (opcional) --fase=<IdpptoFase de OBRA GRUESA>  → otra fase de obra gruesa (por defecto la de GAR 415, b8713cc6). La subpartida
//     «COMPRA DE ACTIVOS (LUMINARIAS, MOTORES)» se busca por nombre en esa fase y, si no existe, se crea.
//   node scripts/agregar-lineas-meta-ppto.js <meta.datos.json> <IdPresupuesto>            → simulación (revierte)
//   node scripts/agregar-lineas-meta-ppto.js <meta.datos.json> <IdPresupuesto> --aplicar
import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const APLICAR = process.argv.includes('--aplicar');
const [archivo, ID_PPTO] = process.argv.slice(2).filter((a) => !a.startsWith('--'));
if (!archivo || !ID_PPTO) throw new Error('Uso: node scripts/agregar-lineas-meta-ppto.js <meta.datos.json> <IdPresupuesto> [--aplicar]');
const faseArg = process.argv.find((a) => a.startsWith('--fase='));
const FASE_OG = faseArg ? faseArg.slice(7) : 'b8713cc6';
const NOMBRE_FC = 'COMPRA DE ACTIVOS (LUMINARIAS, MOTORES)';
let ID_FC = faseArg ? null : 'FC-054646-25'; // en el catálogo de OBRA GRUESA de GAR 415; con --fase se busca por nombre
const aqui = path.dirname(fileURLToPath(import.meta.url));
const metas = JSON.parse(fs.readFileSync(path.resolve(aqui, archivo), 'utf-8'));
const norm = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Za-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim().toUpperCase();
const r2 = (n) => Math.round(n * 100) / 100;
const bi = (s) => { const m = new Map(); const t = norm(s); for (let i = 0; i < t.length - 1; i++) { const g = t.slice(i, i + 2); m.set(g, (m.get(g) ?? 0) + 1); } return m; };
const dice = (a, b) => { const A = bi(a), B = bi(b); let inter = 0, ta = 0, tb = 0; for (const [g, n] of A) { ta += n; inter += Math.min(n, B.get(g) ?? 0); } for (const n of B.values()) tb += n; return ta + tb ? (2 * inter) / (ta + tb) : 0; };
const UM = { UND: 'und', UNID: 'und', UN: 'und', 'UN.': 'und', 'UNID.': 'und', GLB: 'glb', ML: 'ml', M2: 'm2', M3: 'm3', MES: 'mes', PTO: 'pto', KG: 'KG' };
const prefijo = (s) => (String(s).match(/^\s*(\d+)\s*\./) ?? [])[1] ?? null;

const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
await db.query('BEGIN');
try {
  const [ppto] = await q('select * from "ppto_Principal" where "IdPresupuesto"=$1', [ID_PPTO]);
  if (!ppto) throw new Error(`No existe el presupuesto ${ID_PPTO}`);
  const items = await q(`select i.id, i."Item" item, p.descripcion from "ppto_DetalleItems" i join producto p on p.id=i.id_producto where i."IdPresupuesto"=$1`, [ID_PPTO]);
  const porDesc = new Set(items.map((i) => norm(i.descripcion)));
  const sinAsignar = metas.filter((m) => {
    if (porDesc.has(norm(m.desc))) return false;
    let bs = 0;
    for (const c of items) { let s = dice(c.descripcion, m.desc); if (c.item === m.item) s += 0.08; if (s > bs) bs = s; }
    return bs < 0.86;
  });
  if (!sinAsignar.length) { console.log('No hay líneas del META sin ítem (nada que hacer).'); await db.query('ROLLBACK'); process.exit(0); }

  const [fase] = await q('select "IdPresupuestoDetalle" d from "ppto_DetalleFases" where "IdPresupuesto"=$1 and "IdpptoFase"=$2 order by id limit 1', [ID_PPTO, FASE_OG]);
  if (!fase) throw new Error('El presupuesto no tiene la fase OBRA GRUESA');
  if (!ID_FC) {
    const [fc] = await q('select "IdpptoFaseCategoria" id from "ppto_FasesCategorias" where "IdpptoFase"=$1 and upper("Descripcion")=$2 order by id limit 1', [FASE_OG, NOMBRE_FC]);
    ID_FC = fc?.id ?? `FC-${String(Date.now() % 1000000).padStart(6, '0')}-ac`;
    if (!fc) await db.query('insert into "ppto_FasesCategorias" ("IdpptoFaseCategoria","IdpptoFase","Descripcion") values ($1,$2,$3)', [ID_FC, FASE_OG, NOMBRE_FC]);
  }
  if (!(await q('select 1 from "ppto_FasesCategorias" where "IdpptoFaseCategoria"=$1', [ID_FC])).length) throw new Error(`No existe ${ID_FC} en el catálogo`);
  let [cat] = await q('select id from "ppto_DetalleFasesCate" where "IdPresupuestoDetalle"=$1 and "IdpptoFaseCategoria"=$2', [fase.d, ID_FC]);
  const ahora = new Date().toISOString();
  if (!cat) {
    [cat] = await q(
      `insert into "ppto_DetalleFasesCate" ("IdPresupuestoDetalleCategoria","IdPresupuestoDetalle","IdPresupuesto","IdpptoFase","IdpptoFaseCategoria",id_empresa,"CodCentroCto",id_centro_costo,"CostoDirecto","Usuario","FechaCreacion")
       values ($1,$2,$3,$4,$5,$6,'',$7,0,'SISTEMA_CARGA',$8) returning id`,
      [`DFC-${Date.now()}-meta`, fase.d, ID_PPTO, FASE_OG, ID_FC, ppto.id_empresa, ppto.id_centro_costo, ahora]);
  }
  const unidades = new Map((await q('select id, simbolo from unidad_medida')).map((u) => [norm(u.simbolo), u.id]));
  const productos = new Map();
  for (const r of await q(`select id, descripcion from producto order by (codigo like 'SRV-TMB-%') desc, id`)) { const k = norm(r.descripcion); if (!productos.has(k)) productos.set(k, r.id); }
  let siguiente = Number((await q(`select max(substring(codigo from 9)::int) m from producto where codigo ~ '^SRV-TMB-[0-9]+$'`))[0].m ?? 1000);
  const categorias = await q('select id, descripcion from categoria');
  const catDe = (txt) => { const p = prefijo(txt); if (!p) return 10; if (p === '1') return 10; if (p === '6') return 66; const l = categorias.filter((c) => prefijo(c.descripcion) === p); return l.length === 1 ? l[0].id : 10; };
  let orden = Number((await q('select coalesce(max("Orden"),-1)+1 n from "ppto_DetalleItems" where id_detalle_categoria=$1', [cat.id]))[0].n);
  // Una línea por (descripción): si el META trae la misma descripción dos veces, se suman los precios
  const lineas = new Map();
  for (const m of sinAsignar) { const k = norm(m.desc); const l = lineas.get(k) ?? { ...m, pu: 0 }; l.pu += m.pu; lineas.set(k, l); }
  let n = 0, nuevos = 0, meta = 0;
  for (const m of lineas.values()) {
    const idUm = unidades.get(norm(UM[norm(m.um)] ?? m.um)) ?? unidades.get('UND');
    let idProd = productos.get(norm(m.desc));
    if (!idProd) {
      [{ id: idProd }] = await q(`insert into producto (codigo, descripcion, id_categoria, id_unidad_medida, tipo_producto, clase_inventario) values ($1,$2,$3,$4,'SERVICIO','CONSUMIBLE') returning id`, [`SRV-TMB-${++siguiente}`, m.desc.toUpperCase(), catDe(m.categoria), idUm]);
      productos.set(norm(m.desc), idProd);
      nuevos++;
    }
    const unit = r2(m.pu);
    const totalMeta = r2(r2(m.cantidad) * unit);
    await db.query(
      `insert into "ppto_DetalleItems" (id_detalle_categoria,"IdPresupuesto",id_producto,id_unidad_medida,"Item","Cantidad","CostoUnitario","PrecioVenta","CostoTotal","VentaTotal","Orden","CostoUnitarioMeta","CostoTotalMeta")
       values ($1,$2,$3,$4,$5,$6,0,0,0,0,$7,$8,$9)`,
      [cat.id, ID_PPTO, idProd, idUm, m.item, m.cantidad, orden++, unit, totalMeta]);
    n++; meta += totalMeta;
  }
  await db.query(`update "ppto_DetalleFasesCate" c set "CostoDirectoMeta"=s.t from (select id_detalle_categoria id, sum("CostoTotalMeta") t from "ppto_DetalleItems" where "IdPresupuesto"=$1 group by 1) s where c.id=s.id and c."IdPresupuesto"=$1`, [ID_PPTO]);
  await db.query(`update "ppto_DetalleFases" f set "CostoDirectoMeta"=s.t from (select "IdPresupuestoDetalle" d, sum(coalesce("CostoDirectoMeta","CostoDirecto",0)) t from "ppto_DetalleFasesCate" where "IdPresupuesto"=$1 group by 1) s where f."IdPresupuestoDetalle"=s.d and f."IdPresupuesto"=$1`, [ID_PPTO]);
  await db.query(`update "ppto_Principal" p set "CostoDirectoMeta"=s.t from (select sum(coalesce("CostoDirectoMeta","CostoDirecto",0)) t from "ppto_DetalleFases" where "IdPresupuesto"=$1) s where p."IdPresupuesto"=$1`, [ID_PPTO]);
  const [r] = await q('select "CostoDirecto" base, "CostoDirectoMeta" meta from "ppto_Principal" where "IdPresupuesto"=$1', [ID_PPTO]);
  console.log({ lineasAgregadas: n, productosNuevos: nuevos, metaAgregado: meta.toFixed(2), costoBase: r.base, costoMeta: r.meta });
  console.table([...lineas.values()].map((m) => ({ item: m.item, descripcion: m.desc.slice(0, 55), cantidad: m.cantidad, metaUnit: r2(m.pu), categoria: (m.categoria ?? '').slice(0, 30) })));
  await db.query(APLICAR ? 'COMMIT' : 'ROLLBACK');
  console.log(APLICAR ? '\nAPLICADO.' : '\nSIMULACIÓN: se revirtió. Agrega --aplicar.');
} catch (e) {
  await db.query('ROLLBACK').catch(() => {});
  console.error('ERROR:', e.message);
  process.exitCode = 1;
} finally {
  await db.end();
}
