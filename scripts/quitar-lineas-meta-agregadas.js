// Quita de un presupuesto la subpartida «COMPRA DE ACTIVOS (LUMINARIAS, MOTORES)» que agregó agregar-lineas-meta-ppto.js, con todos sus ítems.
// Se detiene si algún ítem tiene Base mayor que 0 (no es una línea agregada por ese script). No borra productos del catálogo.
// Después hay que volver a correr cargar-meta-ppto.js (recalcula los totales).
//   node scripts/quitar-lineas-meta-agregadas.js PPTO-2026-417            → simulación (revierte)
//   node scripts/quitar-lineas-meta-agregadas.js PPTO-2026-417 --aplicar
import 'dotenv/config';
import pg from 'pg';
const APLICAR = process.argv.includes('--aplicar');
const id = process.argv.slice(2).find((a) => !a.startsWith('--'));
if (!id) throw new Error('Uso: node scripts/quitar-lineas-meta-agregadas.js <IdPresupuesto> [--aplicar]');
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();
const q = async (s, p = []) => (await db.query(s, p)).rows;
await db.query('BEGIN');
try {
  const cats = await q(
    `select c.id, c."IdpptoFase" fase from "ppto_DetalleFasesCate" c join "ppto_FasesCategorias" f on f."IdpptoFaseCategoria"=c."IdpptoFaseCategoria"
      where c."IdPresupuesto"=$1 and upper(f."Descripcion")='COMPRA DE ACTIVOS (LUMINARIAS, MOTORES)'`, [id]);
  if (!cats.length) throw new Error(`${id} no tiene la subpartida «COMPRA DE ACTIVOS (LUMINARIAS, MOTORES)»`);
  for (const c of cats) {
    const [{ n, conBase, meta }] = await q(`select count(*)::int n, count(*) filter (where "CostoUnitario" > 0)::int "conBase", coalesce(sum("CostoTotalMeta"),0)::float meta from "ppto_DetalleItems" where id_detalle_categoria=$1`, [c.id]);
    if (conBase > 0) throw new Error(`La subpartida ${c.id} tiene ${conBase} ítem(s) con Base mayor que 0: no es la que agregó el script. No se toca nada.`);
    await db.query('delete from "ppto_DetalleItems" where id_detalle_categoria=$1', [c.id]);
    await db.query('delete from "ppto_DetalleFasesCate" where id=$1', [c.id]);
    console.log(`Quitada la subpartida ${c.id} (fase ${c.fase}): ${n} ítems, Meta ${meta.toFixed(2)}`);
  }
  await db.query(APLICAR ? 'COMMIT' : 'ROLLBACK');
  console.log(APLICAR ? '\nAPLICADO. Ahora corre cargar-meta-ppto.js (con --reglas) para recalcular.' : '\nSIMULACIÓN: se revirtió. Agrega --aplicar.');
} catch (e) { await db.query('ROLLBACK').catch(() => {}); console.error('ERROR:', e.message); process.exitCode = 1; } finally { await db.end(); }
