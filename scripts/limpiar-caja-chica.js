// Limpia fondos de caja chica (y todo lo que cuelga de ellos: gastos, evidencias, rendiciones, ajustes, devoluciones).
//   node scripts/limpiar-caja-chica.js                       → lista los fondos con lo que tiene cada uno (solo lectura)
//   node scripts/limpiar-caja-chica.js --fondos=1,3,4        → simula: dice qué borraría y si algo lo impide
//   node scripts/limpiar-caja-chica.js --fondos=1,3,4 --aplicar [--respaldo=../Backups]
//                                                             → guarda un respaldo (JSON) y borra
// Un fondo con rendición APROBADA/PAGADA tiene documento CCH en Documentos de origen/Tesorería: este script NO lo borra y deja ese
// fondo sin tocar (hay que anular el documento allá primero). Lo demás sí se limpia.
import 'dotenv/config';
import { mkdirSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import pg from 'pg';

const arg = (n) => process.argv.find((a) => a.startsWith(`--${n}=`))?.slice(n.length + 3);
const aplicar = process.argv.includes('--aplicar');
const ids = (arg('fondos') ?? '').split(',').map((x) => Number(x.trim())).filter((x) => Number.isInteger(x) && x > 0);
const carpetaRespaldo = resolve(arg('respaldo') ?? '../Backups');
const UPLOADS_ROOT = resolve(process.env.UPLOADS_DIR ?? join(process.cwd(), 'uploads'));

const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();

const resumen = (where, params = []) =>
  db.query(
    `select f.id, coalesce(a."Anexo", 'Trabajador ' || f.id_trabajador::text) responsable, f.tipo::text tipo, f.estado::text estado, f.fecha::text fecha,
            f.id_centro_costo cc, f.monto_entregado::float entregado,
            (select count(*)::int from caja_gasto g where g.id_fondo = f.id) gastos,
            (select count(*)::int from caja_gasto_archivo x join caja_gasto g on g.id = x.id_gasto where g.id_fondo = f.id) evidencias,
            (select count(*)::int from caja_rendicion r where r.id_fondo = f.id) rendiciones,
            (select count(*)::int from caja_rendicion_documento d join caja_rendicion r on r.id = d.id_rendicion where r.id_fondo = f.id) docs_cch,
            (select count(*)::int from caja_rendicion r where r.id_fondo = f.id and r.id_documento_origen is not null) docs_cch_antiguos
       from caja_fondo f left join anexos a on a.id = f.id_trabajador ${where} order by f.id`,
    params,
  );

if (ids.length === 0) {
  const r = await resumen('');
  console.log('\nFONDOS DE CAJA CHICA (elija los ids y vuelva a correr con --fondos=1,2,3)');
  console.table(r.rows);
  await db.end();
  process.exit(0);
}

const { rows: fondos } = await resumen('where f.id = any($1::int[])', [ids]);
const faltan = ids.filter((i) => !fondos.some((f) => f.id === i));
if (faltan.length) console.log('No existen los fondos:', faltan.join(', '));
console.log('\nFONDOS A LIMPIAR');
console.table(fondos);

const bloqueados = fondos.filter((f) => f.docs_cch > 0 || f.docs_cch_antiguos > 0);
const libres = fondos.filter((f) => !bloqueados.includes(f));
for (const f of bloqueados) {
  console.log(`✖ Fondo ${f.id} (${f.responsable}): tiene ${Math.max(f.docs_cch, f.docs_cch_antiguos)} documento(s) CCH de rendiciones aprobadas. No se toca: anule o borre esos documentos primero (Documentos de origen / Tesorería).`);
}
if (libres.length === 0) {
  console.log('\nNada que borrar.');
  await db.end();
  process.exit(0);
}
const sumar = (k) => libres.reduce((a, f) => a + f[k], 0);
console.log(`\nSe borrarían: ${libres.length} fondo(s), ${sumar('gastos')} gasto(s), ${sumar('evidencias')} evidencia(s), ${sumar('rendiciones')} rendición(es).`);
if (!aplicar) {
  console.log('SIMULACIÓN: no se borró nada. Para borrar agregue --aplicar');
  await db.end();
  process.exit(0);
}

const idsLibres = libres.map((f) => f.id);
// 1) Respaldo de todo lo que se va a borrar.
const tomar = async (sql) => (await db.query(sql, [idsLibres])).rows;
const respaldo = {
  fondos: await tomar('select * from caja_fondo where id = any($1::int[])'),
  ajustes: await tomar('select * from caja_fondo_ajuste where id_fondo = any($1::int[])'),
  devoluciones: await tomar('select * from caja_fondo_devolucion where id_fondo = any($1::int[])'),
  rendiciones: await tomar('select * from caja_rendicion where id_fondo = any($1::int[])'),
  rendicion_documentos: await tomar('select d.* from caja_rendicion_documento d join caja_rendicion r on r.id = d.id_rendicion where r.id_fondo = any($1::int[])'),
  gastos: await tomar('select * from caja_gasto where id_fondo = any($1::int[])'),
  archivos: await tomar('select x.* from caja_gasto_archivo x join caja_gasto g on g.id = x.id_gasto where g.id_fondo = any($1::int[])'),
};
mkdirSync(carpetaRespaldo, { recursive: true });
const sello = new Date().toISOString().replace(/[:.]/g, '-');
const archivoRespaldo = join(carpetaRespaldo, `caja-chica-limpieza-${sello}.json`);
writeFileSync(archivoRespaldo, JSON.stringify(respaldo, null, 1));
console.log('Respaldo guardado en', archivoRespaldo, '(las fotos y PDF de evidencia NO entran en el respaldo)');

// 2) Borrado en una sola transacción: primero lo que depende (gastos, rendiciones), al final el fondo.
const idsGastos = respaldo.gastos.map((g) => g.id);
try {
  await db.query('begin');
  await db.query('delete from caja_gasto where id_fondo = any($1::int[])', [idsLibres]); // sus evidencias caen en cascada
  await db.query('delete from caja_rendicion where id_fondo = any($1::int[])', [idsLibres]);
  const borrados = await db.query('delete from caja_fondo where id = any($1::int[]) returning id', [idsLibres]); // ajustes y devoluciones en cascada
  await db.query('commit');
  console.log(`Borrados ${borrados.rowCount} fondo(s).`);
} catch (e) {
  await db.query('rollback');
  console.error('No se pudo borrar (no se cambió nada):', e.message);
  await db.end();
  process.exit(1);
}

// 3) Fotos y PDF de los gastos borrados.
let carpetas = 0;
for (const id of idsGastos) {
  const ruta = resolve(UPLOADS_ROOT, 'caja-chica', 'gastos', String(id));
  if (!ruta.startsWith(UPLOADS_ROOT)) continue;
  await rm(ruta, { recursive: true, force: true });
  carpetas++;
}
console.log(`Carpetas de evidencia revisadas: ${carpetas}.`);
await db.end();
