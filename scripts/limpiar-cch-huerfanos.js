// Borra documentos CCH (caja chica) que ya no cuelgan de ninguna rendición, con sus pagos y programaciones de Tesorería.
//   node scripts/limpiar-cch-huerfanos.js --docs=52,53              → simula
//   node scripts/limpiar-cch-huerfanos.js --docs=52,53 --aplicar    → respalda (JSON) y borra
// Solo toca los ids indicados y solo si son clase CAJA_CHICA y NO están en caja_rendicion_documento ni caja_rendicion.
import 'dotenv/config';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import pg from 'pg';

const arg = (n) => process.argv.find((a) => a.startsWith(`--${n}=`))?.slice(n.length + 3);
const aplicar = process.argv.includes('--aplicar');
const ids = (arg('docs') ?? '').split(',').map((x) => Number(x.trim())).filter((x) => Number.isInteger(x) && x > 0);
const carpeta = resolve(arg('respaldo') ?? '../Backups');
if (ids.length === 0) {
  console.log('Indique los documentos: --docs=52,53');
  process.exit(1);
}
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();
const { rows } = await db.query(
  `select d.id, d.numero_documento, d.clase_documento::text clase, d.total::float total,
          (select count(*)::int from caja_rendicion_documento x where x.id_documento_origen = d.id)
        + (select count(*)::int from caja_rendicion r where r.id_documento_origen = d.id) en_rendicion,
          (select count(*)::int from pago p where p.id_documento_origen = d.id) pagos,
          (select count(*)::int from pago_programado g where g.id_documento_origen = d.id) progr
     from "documentosOrigen" d where d.id = any($1::int[]) order by d.id`,
  [ids],
);
console.table(rows);
const buenos = [];
for (const id of ids) {
  const d = rows.find((r) => r.id === id);
  if (!d) console.log(`✖ ${id}: no existe.`);
  else if (d.clase !== 'CAJA_CHICA') console.log(`✖ ${id} (${d.numero_documento}): no es un documento de caja chica. No se toca.`);
  else if (d.en_rendicion > 0) console.log(`✖ ${id} (${d.numero_documento}): está en una rendición. No se toca.`);
  else buenos.push(id);
}
if (buenos.length === 0) {
  console.log('Nada que borrar.');
  await db.end();
  process.exit(0);
}
console.log(`Se borrarían los documentos: ${buenos.join(', ')} (con sus pagos y programaciones).`);
if (!aplicar) {
  console.log('SIMULACIÓN: no se borró nada. Para borrar agregue --aplicar');
  await db.end();
  process.exit(0);
}
const tomar = async (sql) => (await db.query(sql, [buenos])).rows;
const respaldo = {
  documentos: await tomar('select * from "documentosOrigen" where id = any($1::int[])'),
  pagos: await tomar('select * from pago where id_documento_origen = any($1::int[])'),
  programaciones: await tomar('select * from pago_programado where id_documento_origen = any($1::int[])'),
};
mkdirSync(carpeta, { recursive: true });
const archivo = join(carpeta, `cch-huerfanos-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
writeFileSync(archivo, JSON.stringify(respaldo, null, 1));
console.log('Respaldo guardado en', archivo);
try {
  await db.query('begin');
  await db.query('delete from pago where id_documento_origen = any($1::int[])', [buenos]);
  await db.query('delete from pago_programado where id_documento_origen = any($1::int[])', [buenos]);
  await db.query('delete from "documentosOrigen" where id = any($1::int[])', [buenos]);
  await db.query('commit');
  console.log('✔ Borrados:', buenos.join(', '));
} catch (e) {
  await db.query('rollback');
  console.error('No se borró nada:', e.message);
}
await db.end();
