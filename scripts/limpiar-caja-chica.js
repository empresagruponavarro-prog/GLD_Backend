// Limpia fondos de caja chica (y todo lo que cuelga de ellos: gastos, evidencias, rendiciones, ajustes, devoluciones).
//   node scripts/limpiar-caja-chica.js
//     → lista todos los fondos con sus documentos CCH y pagos (solo lectura)
//   node scripts/limpiar-caja-chica.js --fondos=1,3,4
//     → simula: dice qué borraría y si algo lo impide
//   node scripts/limpiar-caja-chica.js --responsables="ALFREDO,ALEX PIZARRO" --incluir-pagos
//     → busca por nombre (sin tildes ni mayúsculas); si alguno coincide con más de 1 fondo, se detiene y pide --fondos
//   node scripts/limpiar-caja-chica.js --fondos=1,3,4 --incluir-pagos --aplicar [--respaldo=../Backups]
//     → guarda un respaldo (JSON) y borra
//
// Incluye los documentos CCH de:
//   - apertura del fondo (caja_fondo.id_documento_apertura, modelo NUEVO)
//   - rendiciones (caja_rendicion_documento, incluye documentos de exceso CCH-xxxx-A)
//   - rendiciones antiguas (caja_rendicion.id_documento_origen)
//
// Por defecto NO borra documentos CCH (--incluir-cch) ni pagos/programaciones de Tesorería (--incluir-pagos).
// --incluir-pagos implica --incluir-cch: usar SOLO para pagos de prueba (quedan guardados en el respaldo JSON).
import 'dotenv/config';
import { mkdirSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import pg from 'pg';

const arg = (n) => process.argv.find((a) => a.startsWith(`--${n}=`))?.slice(n.length + 3);
const aplicar = process.argv.includes('--aplicar');
const incluirPagos = process.argv.includes('--incluir-pagos');
const incluirCch = process.argv.includes('--incluir-cch') || incluirPagos;
const idsArg = (arg('fondos') ?? '').split(',').map((x) => Number(x.trim())).filter((x) => Number.isInteger(x) && x > 0);
const responsables = (arg('responsables') ?? '').split(',').map((x) => x.trim()).filter(Boolean);
const carpetaRespaldo = resolve(arg('respaldo') ?? '../Backups');
const UPLOADS_ROOT = resolve(process.env.UPLOADS_DIR ?? join(process.cwd(), 'uploads'));
const norm = (c) => `translate(upper(${c}), 'ÁÉÍÓÚÜÑ', 'AEIOUUN')`;

const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();

const salir = async (codigo) => {
  await db.end();
  process.exit(codigo);
};

// Compatibilidad: comprueba si la BD ya tiene las columnas del modelo NUEVO (id_documento_apertura, modelo).
const { rows: colsFondo } = await db.query(
  `select column_name from information_schema.columns where table_schema = 'public' and table_name = 'caja_fondo'`,
);
const tieneModelo = colsFondo.some((c) => c.column_name === 'modelo');
const tieneApertura = colsFondo.some((c) => c.column_name === 'id_documento_apertura');

const exprModelo = tieneModelo ? `f.modelo::text` : `'ANTERIOR'::text`;
const exprDocApertura = tieneApertura
  ? `(select ap.numero_documento::text from "documentosOrigen" ap where ap.id = f.id_documento_apertura)`
  : `null::text`;
const sqlDocsDeFondo = tieneApertura
  ? `select d.id_documento_origen id from caja_rendicion_documento d join caja_rendicion r on r.id = d.id_rendicion where r.id_fondo = f.id
     union select r.id_documento_origen id from caja_rendicion r where r.id_fondo = f.id and r.id_documento_origen is not null
     union select f.id_documento_apertura id where f.id_documento_apertura is not null`
  : `select d.id_documento_origen id from caja_rendicion_documento d join caja_rendicion r on r.id = d.id_rendicion where r.id_fondo = f.id
     union select r.id_documento_origen id from caja_rendicion r where r.id_fondo = f.id and r.id_documento_origen is not null`;

const docsDeFondo = async (idFondo) => {
  const query = tieneApertura
    ? `select d.id_documento_origen id from caja_rendicion_documento d join caja_rendicion r on r.id = d.id_rendicion where r.id_fondo = $1
       union select r.id_documento_origen id from caja_rendicion r where r.id_fondo = $1 and r.id_documento_origen is not null
       union select f.id_documento_apertura id from caja_fondo f where f.id = $1 and f.id_documento_apertura is not null`
    : `select d.id_documento_origen id from caja_rendicion_documento d join caja_rendicion r on r.id = d.id_rendicion where r.id_fondo = $1
       union select r.id_documento_origen id from caja_rendicion r where r.id_fondo = $1 and r.id_documento_origen is not null`;
  const { rows } = await db.query(query, [idFondo]);
  return rows.map((r) => r.id).filter((id) => Number.isInteger(id) && id > 0);
};

const resumen = (where, params = []) =>
  db.query(
    `select f.id,
            coalesce(a."Anexo", 'Trabajador ' || f.id_trabajador::text) responsable,
            f.empresa,
            f.tipo::text tipo,
            ${exprModelo} modelo,
            f.estado::text estado,
            f.fecha::text fecha,
            f.monto_entregado::float entregado,
            (select count(*)::int from caja_gasto g where g.id_fondo = f.id) gastos,
            (select count(*)::int from caja_gasto_archivo x join caja_gasto g on g.id = x.id_gasto where g.id_fondo = f.id) evidencias,
            (select count(*)::int from caja_rendicion r where r.id_fondo = f.id) rendiciones,
            ${exprDocApertura} doc_apertura,
            (select count(*)::int from (${sqlDocsDeFondo}) docs) docs_cch,
            (select count(*)::int from pago p where p.id_documento_origen in (${sqlDocsDeFondo})) pagos_cch,
            (select count(*)::int from pago_programado pp where pp.id_documento_origen in (${sqlDocsDeFondo})) progr_cch
       from caja_fondo f
       left join anexos a on a.id = f.id_trabajador
       ${where}
       order by f.id`,
    params,
  );

let ids = [...idsArg];

// Selección opcional por nombre cuando no se especifican IDs explícitos.
if (ids.length === 0 && responsables.length > 0) {
  let ambiguo = false;
  let sinCoincidencia = false;
  for (const nombre of responsables) {
    const palabras = nombre.split(/\s+/).filter(Boolean);
    const condiciones = palabras
      .map((_, i) => `${norm('coalesce(a."Anexo", \'\')')} like '%' || translate(upper($${i + 1}), 'ÁÉÍÓÚÜÑ', 'AEIOUUN') || '%'`)
      .join(' and ');
    const { rows } = await resumen(`where ${condiciones}`, palabras);
    console.log(`\nBúsqueda por responsable «${nombre}»: ${rows.length} coincidencia(s).`);
    if (rows.length > 0) console.table(rows);
    if (rows.length === 0) {
      console.log(`✖ Ningún fondo coincide con «${nombre}».`);
      sinCoincidencia = true;
    } else if (rows.length > 1) {
      console.log(`✖ «${nombre}» coincide con ${rows.length} fondos. Indique el ID exacto con --fondos=...`);
      ambiguo = true;
    } else {
      ids.push(rows[0].id);
    }
  }
  if (sinCoincidencia || ambiguo) {
    console.log('\nNo se borró nada. Revise los IDs mostrados y vuelva a ejecutar con --fondos=id1,id2,id3');
    await salir(1);
  }
  ids = [...new Set(ids)];
}

if (ids.length === 0) {
  const r = await resumen('');
  console.log('\nFONDOS DE CAJA CHICA (elija los ids y vuelva a correr con --fondos=1,2,3)');
  console.table(r.rows);
  await salir(0);
}

const { rows: fondos } = await resumen('where f.id = any($1::int[])', [ids]);
const faltan = ids.filter((i) => !fondos.some((f) => f.id === i));
if (faltan.length) console.log('No existen los fondos:', faltan.join(', '));
console.log('\nFONDOS A LIMPIAR');
console.table(fondos);

const bloqueados = [];
const libres = [];
for (const f of fondos) {
  const tieneDocs = f.docs_cch > 0;
  const tienePagos = f.pagos_cch > 0 || f.progr_cch > 0;
  if (tieneDocs && !incluirCch) {
    const extra = tienePagos ? ` y ${f.pagos_cch} pago(s) / ${f.progr_cch} programación(es) en Tesorería (use --incluir-pagos)` : ' (use --incluir-cch)';
    console.log(`✖ Fondo ${f.id} (${f.responsable}): tiene ${f.docs_cch} documento(s) CCH${extra}. No se toca.`);
    bloqueados.push(f);
  } else if (tienePagos && !incluirPagos) {
    console.log(`✖ Fondo ${f.id} (${f.responsable}): sus documentos CCH tienen ${f.pagos_cch} pago(s) y ${f.progr_cch} programación(es) en Tesorería. No se toca (agregue --incluir-pagos SOLO si son de prueba).`);
    bloqueados.push(f);
  } else {
    if (tieneDocs) {
      console.log(`⚠ Fondo ${f.id} (${f.responsable}): se borrarán también ${f.docs_cch} documento(s) CCH${tienePagos ? `, ${f.pagos_cch} pago(s) y ${f.progr_cch} programación(es) de Tesorería` : ''}.`);
    }
    libres.push(f);
  }
}

if (libres.length === 0) {
  console.log('\nNada que borrar.');
  await salir(0);
}

const sumar = (k) => libres.reduce((a, f) => a + f[k], 0);
console.log(
  `\nSe borrarían: ${libres.length} fondo(s), ${sumar('gastos')} gasto(s), ${sumar('evidencias')} evidencia(s), ${sumar('rendiciones')} rendición(es), ${incluirCch ? sumar('docs_cch') : 0} doc(s) CCH, ${incluirPagos ? sumar('pagos_cch') : 0} pago(s), ${incluirPagos ? sumar('progr_cch') : 0} programación(es).`,
);
if (!aplicar) {
  console.log('SIMULACIÓN: no se borró nada. Para borrar agregue --aplicar');
  await salir(0);
}

const idsLibres = libres.map((f) => f.id);
const docsPorFondo = new Map();
const todosDocsSet = new Set();
for (const f of libres) {
  const docs = await docsDeFondo(f.id);
  docsPorFondo.set(f.id, docs);
  for (const id of docs) todosDocsSet.add(id);
}
const todosDocs = [...todosDocsSet];

// Verifica antes de tocar nada que todos los documentos vinculados sean clase CAJA_CHICA.
if (incluirCch && todosDocs.length > 0) {
  const { rows: otros } = await db.query(
    `select id, numero_documento, clase_documento::text clase from "documentosOrigen" where id = any($1::int[]) and clase_documento::text <> 'CAJA_CHICA'`,
    [todosDocs],
  );
  if (otros.length > 0) {
    console.log('✖ Se encontraron documentos que NO son de clase CAJA_CHICA. Abortando sin cambios:');
    console.table(otros);
    await salir(1);
  }
}

// 1) Respaldo JSON completo de todo lo que se va a borrar.
const tomar = async (sql, p = [idsLibres]) => (await db.query(sql, p)).rows;
const respaldo = {
  fondos: await tomar('select * from caja_fondo where id = any($1::int[])'),
  ajustes: await tomar('select * from caja_fondo_ajuste where id_fondo = any($1::int[])'),
  devoluciones: await tomar('select * from caja_fondo_devolucion where id_fondo = any($1::int[])'),
  rendiciones: await tomar('select * from caja_rendicion where id_fondo = any($1::int[])'),
  rendicion_documentos: await tomar('select d.* from caja_rendicion_documento d join caja_rendicion r on r.id = d.id_rendicion where r.id_fondo = any($1::int[])'),
  gastos: await tomar('select * from caja_gasto where id_fondo = any($1::int[])'),
  archivos: await tomar('select x.* from caja_gasto_archivo x join caja_gasto g on g.id = x.id_gasto where g.id_fondo = any($1::int[])'),
  pagos_cch: incluirPagos && todosDocs.length ? await tomar('select * from pago where id_documento_origen = any($1::int[])', [todosDocs]) : [],
  pagos_programados_cch: incluirPagos && todosDocs.length ? await tomar('select * from pago_programado where id_documento_origen = any($1::int[])', [todosDocs]) : [],
  documentos_origen_detalle_cch: incluirCch && todosDocs.length ? await tomar('select * from "ordenCompraDetalle" where id_orden_compra = any($1::int[])', [todosDocs]) : [],
  documentos_origen_cch: incluirCch && todosDocs.length ? await tomar('select * from "documentosOrigen" where id = any($1::int[]) and clase_documento::text = \'CAJA_CHICA\'', [todosDocs]) : [],
};
mkdirSync(carpetaRespaldo, { recursive: true });
const sello = new Date().toISOString().replace(/[:.]/g, '-');
const archivoRespaldo = join(carpetaRespaldo, `caja-chica-limpieza-${sello}.json`);
writeFileSync(archivoRespaldo, JSON.stringify(respaldo, null, 1));
console.log('Respaldo guardado en', archivoRespaldo, '(las fotos y PDF de evidencia no entran en el respaldo)');

// 2) Un fondo a la vez, cada uno en su punto de control: si algo falla, ese fondo queda intacto.
const hechos = [];
await db.query('begin');
for (const f of libres) {
  const gastosDelFondo = respaldo.gastos.filter((g) => g.id_fondo === f.id).map((g) => g.id);
  const docs = docsPorFondo.get(f.id) ?? [];
  await db.query('savepoint fondo');
  try {
    await db.query('delete from caja_gasto where id_fondo = $1', [f.id]); // sus evidencias caen en cascada
    await db.query('delete from caja_rendicion where id_fondo = $1', [f.id]); // filas puente caja_rendicion_documento en cascada
    await db.query('delete from caja_fondo where id = $1', [f.id]); // ajustes y devoluciones en cascada
    if (docs.length > 0 && incluirCch) {
      if (incluirPagos) {
        await db.query('delete from pago where id_documento_origen = any($1::int[])', [docs]);
        await db.query('delete from pago_programado where id_documento_origen = any($1::int[])', [docs]);
      }
      await db.query('delete from "ordenCompraDetalle" where id_orden_compra = any($1::int[])', [docs]);
      await db.query('delete from "documentosOrigen" where id = any($1::int[]) and clase_documento::text = \'CAJA_CHICA\'', [docs]);
    }
    await db.query('release savepoint fondo');
    hechos.push({ f, gastosDelFondo });
    console.log(`✔ Fondo ${f.id} (${f.responsable}) borrado${docs.length && incluirCch ? ` (incluye ${docs.length} doc(s) CCH)` : ''}.`);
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
await salir(0);
