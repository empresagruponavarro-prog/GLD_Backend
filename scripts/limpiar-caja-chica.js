// Limpia fondos de caja chica (y todo lo que cuelga de ellos: gastos, evidencias, rendiciones, ajustes, devoluciones).
//   node scripts/limpiar-caja-chica.js                       → lista los fondos con lo que tiene cada uno (solo lectura)
//   node scripts/limpiar-caja-chica.js --fondos=1,3,4        → simula: dice qué borraría y si algo lo impide
//   node scripts/limpiar-caja-chica.js --fondos=1,3,4 --aplicar [--respaldo=../Backups]
//                                                             → guarda un respaldo (JSON) y borra
// Un fondo con rendición APROBADA/PAGADA tiene documento CCH en Documentos de origen (y Tesorería lo paga): por defecto el script
// NO lo borra y deja ese fondo sin tocar. Con --incluir-cch borra también esos documentos CCH, pero solo si no tienen pagos ni
// programaciones de pago de Tesorería; si los tienen, ese fondo queda intacto y el script lo dice.
// Con --incluir-pagos (implica --incluir-cch) borra además esos pagos y programaciones: SOLO para pagos de prueba, quedan en el respaldo.
import 'dotenv/config';
import { mkdirSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import pg from 'pg';

const arg = (n) => process.argv.find((a) => a.startsWith(`--${n}=`))?.slice(n.length + 3);
const aplicar = process.argv.includes('--aplicar');
const incluirPagos = process.argv.includes('--incluir-pagos');
const incluirCch = process.argv.includes('--incluir-cch') || incluirPagos;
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

const tieneCch = (f) => f.docs_cch > 0 || f.docs_cch_antiguos > 0;
const bloqueados = incluirCch ? [] : fondos.filter(tieneCch);
const libres = fondos.filter((f) => !bloqueados.includes(f));
for (const f of bloqueados) {
  console.log(`✖ Fondo ${f.id} (${f.responsable}): tiene ${Math.max(f.docs_cch, f.docs_cch_antiguos)} documento(s) CCH de rendiciones aprobadas. No se toca (agregue --incluir-cch para borrarlos también si no tienen pagos en Tesorería).`);
}
if (incluirCch) {
  for (const f of libres.filter(tieneCch)) console.log(`⚠ Fondo ${f.id} (${f.responsable}): se borrarían también ${Math.max(f.docs_cch, f.docs_cch_antiguos)} documento(s) CCH ${incluirPagos ? '(y sus pagos y programaciones de Tesorería).' : '(solo si no tienen pagos).'}`);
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
const tomar = async (sql, p = [idsLibres]) => (await db.query(sql, p)).rows;
const docsCch = await tomar(
  `select d.id_documento_origen id from caja_rendicion_documento d join caja_rendicion r on r.id = d.id_rendicion where r.id_fondo = any($1::int[])
   union select r.id_documento_origen from caja_rendicion r where r.id_fondo = any($1::int[]) and r.id_documento_origen is not null`,
);
const respaldo = {
  fondos: await tomar('select * from caja_fondo where id = any($1::int[])'),
  ajustes: await tomar('select * from caja_fondo_ajuste where id_fondo = any($1::int[])'),
  devoluciones: await tomar('select * from caja_fondo_devolucion where id_fondo = any($1::int[])'),
  rendiciones: await tomar('select * from caja_rendicion where id_fondo = any($1::int[])'),
  rendicion_documentos: await tomar('select d.* from caja_rendicion_documento d join caja_rendicion r on r.id = d.id_rendicion where r.id_fondo = any($1::int[])'),
  gastos: await tomar('select * from caja_gasto where id_fondo = any($1::int[])'),
  archivos: await tomar('select x.* from caja_gasto_archivo x join caja_gasto g on g.id = x.id_gasto where g.id_fondo = any($1::int[])'),
  pagos_cch: incluirPagos ? await tomar('select * from pago where id_documento_origen = any($1::int[])', [docsCch.map((d) => d.id)]) : [],
  pagos_programados_cch: incluirPagos ? await tomar('select * from pago_programado where id_documento_origen = any($1::int[])', [docsCch.map((d) => d.id)]) : [],
  documentos_origen_cch: incluirCch ? await tomar('select * from "documentosOrigen" where id = any($1::int[])', [docsCch.map((d) => d.id)]) : [],
};
mkdirSync(carpetaRespaldo, { recursive: true });
const sello = new Date().toISOString().replace(/[:.]/g, '-');
const archivoRespaldo = join(carpetaRespaldo, `caja-chica-limpieza-${sello}.json`);
writeFileSync(archivoRespaldo, JSON.stringify(respaldo, null, 1));
console.log('Respaldo guardado en', archivoRespaldo, '(las fotos y PDF de evidencia no entran en el respaldo)');

// 2) Un fondo a la vez, cada uno en su punto de control: si algo lo impide (p. ej. un documento CCH ya pagado), ese fondo queda intacto.
const hechos = [];
await db.query('begin');
for (const f of libres) {
  const gastosDelFondo = respaldo.gastos.filter((g) => g.id_fondo === f.id).map((g) => g.id);
  await db.query('savepoint fondo');
  try {
    if (incluirCch) {
      const { rows: docs } = await db.query(
        `select d.id_documento_origen id from caja_rendicion_documento d join caja_rendicion r on r.id = d.id_rendicion where r.id_fondo = $1
         union select r.id_documento_origen from caja_rendicion r where r.id_fondo = $1 and r.id_documento_origen is not null`,
        [f.id],
      );
      if (docs.length && incluirPagos) {
        await db.query('delete from pago where id_documento_origen = any($1::int[])', [docs.map((d) => d.id)]);
        await db.query('delete from pago_programado where id_documento_origen = any($1::int[])', [docs.map((d) => d.id)]);
      }
      if (docs.length) await db.query('delete from "documentosOrigen" where id = any($1::int[])', [docs.map((d) => d.id)]);
    }
    await db.query('delete from caja_gasto where id_fondo = $1', [f.id]); // sus evidencias caen en cascada
    await db.query('delete from caja_rendicion where id_fondo = $1', [f.id]); // sus documentos CCH (filas puente) en cascada
    await db.query('delete from caja_fondo where id = $1', [f.id]); // ajustes y devoluciones en cascada
    await db.query('release savepoint fondo');
    hechos.push({ f, gastosDelFondo });
    console.log(`✔ Fondo ${f.id} (${f.responsable}) borrado.`);
  } catch (e) {
    await db.query('rollback to savepoint fondo');
    console.log(`✖ Fondo ${f.id} (${f.responsable}) NO se borró y quedó intacto: ${e.message}`);
  }
}
await db.query('commit');

// 3) Fotos y PDF de los gastos de los fondos borrados.
let carpetas = 0;
for (const { gastosDelFondo } of hechos) {
  for (const id of gastosDelFondo) {
    const ruta = resolve(UPLOADS_ROOT, 'caja-chica', 'gastos', String(id));
    if (!ruta.startsWith(UPLOADS_ROOT)) continue;
    await rm(ruta, { recursive: true, force: true });
    carpetas++;
  }
}
console.log(`Fondos borrados: ${hechos.length} de ${libres.length}. Carpetas de evidencia revisadas: ${carpetas}.`);
await db.end();
