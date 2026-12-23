// Borra uno o varios presupuestos EN_DESARROLLO (ítems, subpartidas, partidas, historial y cabecera) — una transacción.
// Se detiene sin tocar nada si algún presupuesto no está en desarrollo, o si algo del sistema depende de él (cotizaciones, paquetes,
// requerimientos, compromisos…: la base lo rechaza y el mensaje dice cuál tabla).
// El centro de costos NO se borra. Haz una copia de la base antes de aplicar.
//   node scripts/borrar-presupuesto.js PPTO-2026-414 PPTO-2026-417            → simulación (revierte)
//   node scripts/borrar-presupuesto.js PPTO-2026-414 PPTO-2026-417 --aplicar
import 'dotenv/config';
import pg from 'pg';

const APLICAR = process.argv.includes('--aplicar');
const ids = process.argv.slice(2).filter((a) => !a.startsWith('--'));
if (!ids.length) throw new Error('Uso: node scripts/borrar-presupuesto.js <IdPresupuesto> [<IdPresupuesto>…] [--aplicar]');
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
await db.query('BEGIN');
try {
  for (const id of ids) {
    const [p] = await q('select "IdPresupuesto" id, estado_ppto estado, id_centro_costo cc, "Usuario" usuario from "ppto_Principal" where "IdPresupuesto"=$1', [id]);
    if (!p) throw new Error(`No existe ${id}`);
    if (p.estado !== 'EN_DESARROLLO') throw new Error(`${id} está ${p.estado}: solo se borran los EN_DESARROLLO`);
    const [{ n }] = await q('select count(*)::int n from "ppto_DetalleItems" where "IdPresupuesto"=$1', [id]);
    const borrados = {};
    for (const [t, sql] of [
      ['items', 'delete from "ppto_DetalleItems" where "IdPresupuesto"=$1'],
      ['subpartidas', 'delete from "ppto_DetalleFasesCate" where "IdPresupuesto"=$1'],
      ['partidas', 'delete from "ppto_DetalleFases" where "IdPresupuesto"=$1'],
      ['historial', 'delete from "ppto_Principal_Historial" where "IdPresupuesto"=$1'],
      ['presupuesto', 'delete from "ppto_Principal" where "IdPresupuesto"=$1'],
    ]) {
      try { borrados[t] = (await db.query(sql, [id])).rowCount; }
      catch (e) { throw new Error(`${id}: no se puede borrar (${t}): ${e.detail ?? e.message}`); }
    }
    console.log(id, `(creado por ${p.usuario}, centro de costos ${p.cc}, ${n} ítems)`, borrados);
    await db.query(`update "CentroCostos" c set presupuesto_estado=null, presupuesto_monto=null, presupuesto_costo_directo=null where c.id=$1 and not exists (select 1 from "ppto_Principal" x where x.id_centro_costo=c.id and x.estado_ppto <> 'ANULADO')`, [p.cc]);
  }
  await db.query(APLICAR ? 'COMMIT' : 'ROLLBACK');
  console.log(APLICAR ? '\nAPLICADO.' : '\nSIMULACIÓN: se revirtió. Agrega --aplicar.');
} catch (e) {
  await db.query('ROLLBACK').catch(() => {});
  console.error('ERROR:', e.message);
  process.exitCode = 1;
} finally {
  await db.end();
}
