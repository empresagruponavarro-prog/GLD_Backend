// Carga el PRESUPUESTO META de un presupuesto ya creado (CostoUnitarioMeta) desde el Excel META (scripts/<meta>.datos.json: hojas por categoría
// con ITEM, CATEGORIA, DESCRIPCION, UM, Cantidad, P.U PROVEEDOR). El Base no se toca.
// - Cada línea del META se asocia a un ítem del presupuesto por descripción (igual) y, si hay varias, por número de ítem; si no, por parecido (≥ 0,86).
// - Si un ítem tiene suministro e instalación en líneas distintas del META, el precio Meta es la suma.
// - Ítems sin línea en el META quedan sin Meta propio (= Base).
// - Los productos creados por el cargador (SRV-TMB en categoría 1. CD - CIVIL por defecto) toman la categoría que dice el META.
//
//   node scripts/cargar-meta-ppto.js <meta.datos.json> <IdPresupuesto>            → simulación (revierte)
//   node scripts/cargar-meta-ppto.js <meta.datos.json> <IdPresupuesto> --aplicar
//   (opcional) --base-mod  → si las líneas del META traen «base» (columna ITEMIZADO) distinta del precio Base del contrato, se guarda como
//                            «P.U. Base modificado» (CostoUnitarioBaseMod) del ítem; el Meta sigue siendo el P.U PROVEEDOR
//   (opcional) --limpiar-meta  → antes de cargar, quita el Meta (y el P.U. Base mod. si se usa --base-mod) de TODOS los ítems del presupuesto, para repetir
//                                una carga sin que queden precios de una corrida anterior
//   (opcional) --reglas=<archivo.json>  → asociaciones a mano de líneas del META a un ítem (hoja + ítem + inicio de descripción → ítem destino)
import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const APLICAR = process.argv.includes('--aplicar');
const BASE_MOD = process.argv.includes('--base-mod');
const LIMPIAR = process.argv.includes('--limpiar-meta');
const [archivo, ID_PPTO] = process.argv.slice(2).filter((a) => !a.startsWith('--'));
if (!archivo || !ID_PPTO) throw new Error('Uso: node scripts/cargar-meta-ppto.js <meta.datos.json> <IdPresupuesto> [--aplicar]');
const aqui = path.dirname(fileURLToPath(import.meta.url));
const metas = JSON.parse(fs.readFileSync(path.resolve(aqui, archivo), 'utf-8'));
const reglasArg = process.argv.find((a) => a.startsWith('--reglas='));
const reglas = reglasArg ? JSON.parse(fs.readFileSync(path.resolve(aqui, reglasArg.slice(9)), 'utf-8')) : [];
const norm = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Za-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim().toUpperCase();
const r2 = (n) => Math.round(n * 100) / 100;
const bi = (s) => { const m = new Map(); const t = norm(s); for (let i = 0; i < t.length - 1; i++) { const g = t.slice(i, i + 2); m.set(g, (m.get(g) ?? 0) + 1); } return m; };
const dice = (a, b) => { const A = bi(a), B = bi(b); let inter = 0, ta = 0, tb = 0; for (const [g, n] of A) { ta += n; inter += Math.min(n, B.get(g) ?? 0); } for (const n of B.values()) tb += n; return ta + tb ? (2 * inter) / (ta + tb) : 0; };
const prefijo = (s) => (String(s).match(/^\s*(\d+)\s*\./) ?? [])[1] ?? null;

const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
await db.query('BEGIN');
try {
  if (LIMPIAR) await db.query(`update "ppto_DetalleItems" set "CostoUnitarioMeta"=null, "CostoTotalMeta"="CostoTotal"${BASE_MOD ? ', "CostoUnitarioBaseMod"=null' : ''} where "IdPresupuesto"=$1`, [ID_PPTO]);
  const items = await q(
    `select i.id, i."Item" item, i."Cantidad" cantidad, i."CostoUnitario" cu, i."CostoTotal" base, i.id_producto, p.descripcion, p.codigo, p.id_categoria, f."IdpptoFase" fase
       from "ppto_DetalleItems" i join producto p on p.id=i.id_producto
       join "ppto_DetalleFasesCate" c on c.id=i.id_detalle_categoria join "ppto_DetalleFases" f on f."IdPresupuestoDetalle"=c."IdPresupuestoDetalle"
      where i."IdPresupuesto"=$1`, [ID_PPTO]);
  if (!items.length) throw new Error(`El presupuesto ${ID_PPTO} no tiene ítems`);
  const porDesc = new Map();
  for (const it of items) (porDesc.get(norm(it.descripcion)) ?? porDesc.set(norm(it.descripcion), []).get(norm(it.descripcion))).push(it);

  const acumulado = new Map(); // id ítem → { pu, lineas[], categoria }
  const sinAsignar = [];
  for (const m of metas) {
    let cand = porDesc.get(norm(m.desc)) ?? [];
    let it = null;
    const regla = reglas.find((r) => r.hoja === m.hoja && r.item === m.item && norm(m.desc).startsWith(norm(r.descInicia)));
    if (regla) {
      it = items.find((x) => x.item === regla.destino.item && x.fase === regla.destino.fase && norm(x.descripcion).includes(norm(regla.destino.descContiene))) ?? null;
      if (!it) throw new Error(`La regla de ${m.hoja} ${m.item} no encuentra su ítem destino ${regla.destino.item}`);
    }
    if (it) { /* asociado por regla */ }
    else if (cand.length === 1) it = cand[0];
    else if (cand.length > 1) it = cand.find((c) => c.item === m.item) ?? cand[0];
    if (!it) {
      let best = null, bs = 0;
      for (const c of items) { let s = dice(c.descripcion, m.desc); if (c.item === m.item) s += 0.08; if (s > bs) { bs = s; best = c; } }
      if (best && bs >= 0.86) it = best;
    }
    if (!it) { sinAsignar.push(m); continue; }
    const a = acumulado.get(it.id) ?? { it, pu: 0, base: 0, lineas: [], categoria: m.categoria };
    a.pu += m.pu; a.base += Number(m.base ?? 0); a.lineas.push(m);
    acumulado.set(it.id, a);
  }

  const categorias = await q('select id, codigo, descripcion from categoria');
  const catDe = (txt) => {
    const p = prefijo(txt);
    if (!p) return null;
    if (p === '1') return categorias.find((c) => c.id === 10) ?? null;
    if (p === '6') return categorias.find((c) => c.id === 66) ?? null;
    const l = categorias.filter((c) => prefijo(c.descripcion) === p);
    return l.length === 1 ? l[0] : null;
  };

  let aplicados = 0, omitidosCero = 0, sumaMeta = 0, catCambiadas = 0;
  let baseModGuardadas = 0;
  for (const { it, pu, base, categoria } of acumulado.values()) {
    const unit = r2(pu);
    if (unit < 0.01) { omitidosCero++; continue; }
    const total = r2(r2(Number(it.cantidad)) * unit);
    await db.query('update "ppto_DetalleItems" set "CostoUnitarioMeta"=$1, "CostoTotalMeta"=$2 where id=$3', [unit, total, it.id]);
    aplicados++;
    if (BASE_MOD && base > 0.01 && Math.abs(r2(base) - Number(it.cu)) > 0.005) {
      await db.query('update "ppto_DetalleItems" set "CostoUnitarioBaseMod"=$1 where id=$2', [r2(base), it.id]);
      baseModGuardadas++;
    }
    sumaMeta += total;
    if (it.codigo?.startsWith('SRV-TMB-') && it.id_categoria === 10 && categoria) {
      const c = catDe(categoria);
      if (c && c.id !== it.id_categoria) { await db.query('update producto set id_categoria=$1 where id=$2', [c.id, it.id_producto]); catCambiadas++; }
    }
  }
  // Meta efectivo en subpartidas, partidas y presupuesto (mismas reglas que recalcularMeta)
  await db.query(`update "ppto_DetalleItems" i set "CostoTotalMeta" = i."CostoTotal" where i."IdPresupuesto"=$1 and i."CostoUnitarioMeta" is null and i."CostoTotalMeta" is distinct from i."CostoTotal"`, [ID_PPTO]);
  await db.query(`update "ppto_DetalleFasesCate" c set "CostoDirectoMeta"=s.t from (select id_detalle_categoria id, sum("CostoTotalMeta") t from "ppto_DetalleItems" where "IdPresupuesto"=$1 group by 1) s where c.id=s.id and c."IdPresupuesto"=$1`, [ID_PPTO]);
  await db.query(`update "ppto_DetalleFases" f set "CostoDirectoMeta"=s.t from (select "IdPresupuestoDetalle" d, sum(coalesce("CostoDirectoMeta","CostoDirecto",0)) t from "ppto_DetalleFasesCate" where "IdPresupuesto"=$1 group by 1) s where f."IdPresupuestoDetalle"=s.d and f."IdPresupuesto"=$1`, [ID_PPTO]);
  await db.query(`update "ppto_Principal" p set "CostoDirectoMeta"=s.t from (select sum(coalesce("CostoDirectoMeta","CostoDirecto",0)) t from "ppto_DetalleFases" where "IdPresupuesto"=$1) s where p."IdPresupuesto"=$1`, [ID_PPTO]);

  const [res] = await q(`select "CostoDirecto" base, "CostoDirectoMeta" meta from "ppto_Principal" where "IdPresupuesto"=$1`, [ID_PPTO]);
  const conMeta = acumulado.size - omitidosCero;
  console.log({ lineasMeta: metas.length, itemsConMeta: conMeta, itemsSinMeta: items.length - conMeta, lineasSinAsignar: sinAsignar.length, sumadasVariasLineas: [...acumulado.values()].filter((a) => a.lineas.length > 1).length, categoriasDeProductosCorregidas: catCambiadas, ...(BASE_MOD ? { baseModificadaGuardada: baseModGuardadas } : {}) });
  console.log({ costoBase: res.base, costoMeta: res.meta, metaDeLosItemsConPrecioMeta: sumaMeta.toFixed(2) });
  console.table(await q(`select f."IdpptoFase" fase, sum(c."CostoDirecto") base, sum(c."CostoDirectoMeta") meta from "ppto_DetalleFases" f join "ppto_DetalleFasesCate" c on c."IdPresupuestoDetalle"=f."IdPresupuestoDetalle" where f."IdPresupuesto"=$1 group by 1`, [ID_PPTO]));
  if (sinAsignar.length) console.log('Líneas del META sin ítem en el presupuesto:\n  ' + sinAsignar.map((m) => `${m.hoja} ${m.item} ${m.desc.slice(0, 60)} (${m.cantidad} x ${m.pu})`).join('\n  '));
  await db.query(APLICAR ? 'COMMIT' : 'ROLLBACK');
  console.log(APLICAR ? '\nAPLICADO.' : '\nSIMULACIÓN: se revirtió. Agrega --aplicar.');
} catch (e) {
  await db.query('ROLLBACK').catch(() => {});
  console.error('ERROR:', e.message);
  process.exitCode = 1;
} finally {
  await db.end();
}
