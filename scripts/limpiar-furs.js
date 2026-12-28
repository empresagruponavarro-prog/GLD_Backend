// Borra FURs (requerimientos) y todo lo que cuelga de ellos, salvo los de las personas que se conservan.
//   node scripts/limpiar-furs.js --conservar="NOMBRE UNO,NOMBRE DOS"                       → lista y simula (no borra)
//   node scripts/limpiar-furs.js --conservar="..." --incluir-documentos                    → simula incluyendo órdenes/pagos
//   node scripts/limpiar-furs.js --conservar="..." --incluir-documentos --aplicar [--respaldo=../Backups]
// El nombre se busca dentro del nombre del anexo, sin importar tildes ni mayúsculas; quien solicita el FUR es el «solicitante».
// Un FUR con documentos de origen (órdenes de compra/servicio) solo se borra con --incluir-documentos, que borra también esos
// documentos con sus pagos y programaciones de Tesorería. Si algún documento ya tiene movimientos de almacén, deductivos o
// valorizaciones, ese FUR NO se toca y el script lo dice. Cada FUR se borra aparte: si uno falla, los demás siguen.
import 'dotenv/config';
import { mkdirSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import pg from 'pg';

const arg = (n) => process.argv.find((a) => a.startsWith(`--${n}=`))?.slice(n.length + 3);
const aplicar = process.argv.includes('--aplicar');
const incluirVal = process.argv.includes('--incluir-valorizaciones');
const incluirAlm = process.argv.includes('--incluir-almacen');
// Salidas de almacén de prueba (por número, p. ej. SAL-000003) que se borran junto con el FUR cuyos productos tocan.
const numerosSalidas = (arg('incluir-salidas') ?? '').split(',').map((x) => x.trim()).filter(Boolean);
const incluirDocs = process.argv.includes('--incluir-documentos') || incluirVal || incluirAlm;
const nombres = (arg('conservar') ?? '').split(',').map((x) => x.trim()).filter(Boolean);
const carpetaRespaldo = resolve(arg('respaldo') ?? '../Backups');
const UPLOADS_ROOT = resolve(process.env.UPLOADS_DIR ?? join(process.cwd(), 'uploads'));
const norm = (c) => `translate(upper(${c}), 'ÁÉÍÓÚÜÑ', 'AEIOUUN')`;

if (nombres.length === 0) {
  console.log('Indique a quién conservar: --conservar="NOMBRE UNO,NOMBRE DOS"');
  process.exit(1);
}
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();
const salir = async (codigo) => {
  await db.end();
  process.exit(codigo);
};

// 1) A quién se conserva: cada nombre debe coincidir con exactamente una persona.
const conservarIds = [];
for (const nombre of nombres) {
  // Todas las palabras del nombre deben aparecer, en cualquier orden (en el maestro puede estar «APELLIDO NOMBRE»).
  const palabras = nombre.split(/\s+/).filter(Boolean);
  const condiciones = palabras.map((_, i) => `${norm('a."Anexo"')} like '%' || translate(upper($${i + 1}), 'ÁÉÍÓÚÜÑ', 'AEIOUUN') || '%'`).join(' and ');
  const { rows } = await db.query(
    `select a.id, a."Anexo" nombre, (select count(*)::int from requerimiento r where r.id_solicitante = a.id) furs
       from anexos a where ${condiciones} order by a.id`,
    palabras,
  );
  console.log(`\nSe conserva «${nombre}»:`);
  console.table(rows);
  if (rows.length === 0) {
    console.log(`✖ Ninguna persona se llama así. No se hizo nada.`);
    await salir(1);
  }
  const conFurs = rows.filter((r) => r.furs > 0);
  const elegidos = conFurs.length > 0 ? conFurs : rows;
  if (elegidos.length > 1) console.log(`⚠ Coinciden varias personas con «${nombre}»: se conservan los FUR de todas las de la tabla que tienen FUR.`);
  conservarIds.push(...elegidos.map((r) => r.id));
}

// 2) Qué FUR se borrarían y qué cuelga de cada uno.
const { rows: furs } = await db.query(
  `select r.id, r.numero, r.estado::text estado, r.fecha::text fecha, coalesce(a."Anexo", '?') solicitante,
          (select count(*)::int from cotizacion c where c.id_requerimiento = r.id) cotiz,
          (select count(*)::int from "documentosOrigen" d where d.id_requerimiento = r.id
              or d.id_cotizacion in (select c.id from cotizacion c where c.id_requerimiento = r.id)) docs
     from requerimiento r left join anexos a on a.id = r.id_solicitante
    where r.id_solicitante <> all($1::int[]) order by r.id`,
  [conservarIds],
);
const { rows: [{ total, quedan }] } = await db.query(
  `select count(*)::int total, count(*) filter (where id_solicitante = any($1::int[]))::int quedan from requerimiento`,
  [conservarIds],
);
console.log(`\nFUR en total: ${total}. Se conservan: ${quedan}. Se borrarían: ${furs.length}.`);
console.table(furs);

// Lo que impide borrar un FUR de forma segura.
const bloqueos = new Map();
const docsDeFur = async (id) =>
  (
    await db.query(
      `select d.id from "documentosOrigen" d where d.id_requerimiento = $1
        or d.id_cotizacion in (select c.id from cotizacion c where c.id_requerimiento = $1)`,
      [id],
    )
  ).rows.map((x) => x.id);
for (const f of furs) {
  const motivos = [];
  const docs = await docsDeFur(f.id);
  if (docs.length && !incluirDocs) motivos.push(`tiene ${docs.length} documento(s) de origen (agregue --incluir-documentos)`);
  if (docs.length) {
    const cuenta = async (sql, etiqueta) => {
      const n = (await db.query(sql, [docs])).rows[0].n;
      if (n > 0) motivos.push(`${n} ${etiqueta}`);
    };
    if (!incluirAlm) await cuenta('select count(*)::int n from almacen_documento where id_orden_compra = any($1::int[])', 'movimiento(s) de almacén (agregue --incluir-almacen si es de prueba)');
    if (!incluirVal) await cuenta('select count(*)::int n from deductivo_proveedor where id_documento_origen = any($1::int[])', 'deductivo(s) (agregue --incluir-valorizaciones)');
    if (!incluirVal) await cuenta(
      `select count(*)::int n from valorizacion_linea v join "ordenCompraDetalle" l on l.id = v.id_orden_detalle where l.id_orden_compra = any($1::int[])`,
      'línea(s) de valorización (agregue --incluir-valorizaciones)',
    );
    if (!incluirVal) await cuenta(
      'select count(*)::int n from valorizacion v join contrato_valorizacion c on c.id = v.id_contrato where c.id_documento_origen = any($1::int[])',
      'valorización(es) de contrato (agregue --incluir-valorizaciones)',
    );
    await cuenta(
      'select count(*)::int n from "documentosOrigen" where id_orden_base = any($1::int[]) and id <> all($1::int[])',
      'orden(es) adicional(es) de otro FUR',
    );
  }
  if (motivos.length) bloqueos.set(f.id, motivos);
}
// Almacén (solo con --incluir-almacen): se borran los movimientos de la orden SOLO si cada producto que tocan no tiene ningún otro
// movimiento y su stock coincide con su kardex; así dejar el producto en 0 es exacto. Si no, ese FUR no se toca.
const idsSalidas = numerosSalidas.length
  ? (await db.query('select id from almacen_documento where numero = any($1::text[])', [numerosSalidas])).rows.map((x) => x.id)
  : [];
if (numerosSalidas.length && idsSalidas.length !== numerosSalidas.length) {
  console.log(`✖ No se encontraron todas las salidas indicadas (${numerosSalidas.join(', ')}). No se hizo nada.`);
  await salir(1);
}
// Movimientos de la orden y, si se indicó, las salidas de prueba que tocan los mismos productos.
const docsAlmacenDe = async (ids) => {
  const base = (await db.query('select id from almacen_documento where id_orden_compra = any($1::int[])', [ids])).rows.map((x) => x.id);
  if (base.length === 0 || idsSalidas.length === 0) return base;
  const { rows } = await db.query(
    `select distinct k.id_documento id from almacen_kardex k where k.id_documento = any($2::int[])
        and k.id_producto in (select id_producto from almacen_kardex where id_documento = any($1::int[]))`,
    [base, idsSalidas],
  );
  return [...new Set([...base, ...rows.map((x) => x.id)])];
};
if (incluirAlm) {
  const mapaAlm = new Map();
  for (const f of furs) {
    if (bloqueos.has(f.id)) continue;
    const docs = await docsDeFur(f.id);
    const alm = docs.length ? await docsAlmacenDe(docs) : [];
    if (alm.length) mapaAlm.set(f.id, alm);
  }
  let cambio = true;
  while (cambio) {
    cambio = false;
    const todos = [...mapaAlm.values()].flat();
    for (const [idFur, alm] of mapaAlm) {
      const { rows } = await db.query(
        `select p.id, p.descripcion, p.stock::float stock,
                (select count(*)::int from almacen_kardex k where k.id_producto = p.id and k.id_documento <> all($2::int[])) otros,
                (select coalesce(sum(k.cantidad_entrada) - sum(k.cantidad_salida), 0)::float from almacen_kardex k where k.id_producto = p.id) neto
           from producto p where p.id in (select id_producto from almacen_kardex where id_documento = any($1::int[]))`,
        [alm, todos],
      );
      const motivos = [];
      for (const r of rows) {
        if (r.otros > 0) motivos.push(`el producto «${r.descripcion}» tiene ${r.otros} movimiento(s) de almacén de otras operaciones`);
        else if (Math.abs(r.stock - r.neto) > 0.0001) motivos.push(`el stock de «${r.descripcion}» (${r.stock}) no coincide con su kardex (${r.neto})`);
      }
      if (motivos.length) {
        bloqueos.set(idFur, motivos);
        mapaAlm.delete(idFur);
        cambio = true;
        break;
      }
    }
  }
}
for (const [id, motivos] of bloqueos) {
  const f = furs.find((x) => x.id === id);
  console.log(`✖ FUR ${f.numero} (${f.solicitante}): no se toca: ${motivos.join('; ')}.`);
}
const libres = furs.filter((f) => !bloqueos.has(f.id));
console.log(`\nSe borrarían ${libres.length} FUR${incluirDocs ? ' con sus documentos, pagos y cotizaciones' : ''}.`);
if (!aplicar || libres.length === 0) {
  console.log(libres.length === 0 ? 'Nada que borrar.' : 'SIMULACIÓN: no se borró nada. Para borrar agregue --aplicar');
  await salir(0);
}

// 3) Respaldo (JSON) de todo lo que se va a borrar.
const idsFur = libres.map((f) => f.id);
const idsDocs = [];
for (const id of idsFur) idsDocs.push(...(await docsDeFur(id)));
const tomar = async (sql, p) => (await db.query(sql, [p])).rows;
const idsCot = (await tomar('select id from cotizacion where id_requerimiento = any($1::int[])', idsFur)).map((x) => x.id);
const idsAlm = [];
if (incluirAlm) for (const id of idsDocs.length ? [idsDocs] : []) idsAlm.push(...(await docsAlmacenDe(id)));
const respaldo = {
  requerimientos: await tomar('select * from requerimiento where id = any($1::int[])', idsFur),
  detalles: await tomar('select * from requerimiento_detalle where id_requerimiento = any($1::int[])', idsFur),
  eventos: await tomar('select * from requerimiento_evento where id_requerimiento = any($1::int[])', idsFur),
  cotizaciones: await tomar('select * from cotizacion where id = any($1::int[])', idsCot),
  cotizacion_detalles: await tomar('select * from cotizacion_detalle where id_cotizacion = any($1::int[])', idsCot),
  cotizacion_archivos: await tomar(
    'select x.* from cotizacion_detalle_archivo x join cotizacion_detalle d on d.id = x.id_cotizacion_detalle where d.id_cotizacion = any($1::int[])',
    idsCot,
  ),
  documentos: await tomar('select * from "documentosOrigen" where id = any($1::int[])', idsDocs),
  documento_lineas: await tomar('select * from "ordenCompraDetalle" where id_orden_compra = any($1::int[])', idsDocs),
  contratos: await tomar('select * from contrato_valorizacion where id_documento_origen = any($1::int[])', idsDocs),
  valorizaciones: await tomar('select v.* from valorizacion v join contrato_valorizacion c on c.id = v.id_contrato where c.id_documento_origen = any($1::int[])', idsDocs),
  valorizacion_lineas: await tomar('select l.* from valorizacion_linea l join valorizacion v on v.id = l.id_valorizacion join contrato_valorizacion c on c.id = v.id_contrato where c.id_documento_origen = any($1::int[])', idsDocs),
  valorizacion_deductivos: await tomar('select d.* from valorizacion_deductivo d join valorizacion v on v.id = d.id_valorizacion join contrato_valorizacion c on c.id = v.id_contrato where c.id_documento_origen = any($1::int[])', idsDocs),
  deductivos: await tomar('select * from deductivo_proveedor where id_documento_origen = any($1::int[])', idsDocs),
  almacen_documentos: await tomar('select * from almacen_documento where id = any($1::int[])', idsAlm),
  almacen_detalles: await tomar('select * from almacen_documento_detalle where id_documento = any($1::int[])', idsAlm),
  almacen_kardex: await tomar('select * from almacen_kardex where id_documento = any($1::int[])', idsAlm),
  productos_afectados: await tomar('select * from producto where id in (select id_producto from almacen_kardex where id_documento = any($1::int[]))', idsAlm),
  stock_almacen_afectado: await tomar('select * from stock_almacen where id_producto in (select id_producto from almacen_kardex where id_documento = any($1::int[]))', idsAlm),
  pagos: await tomar('select * from pago where id_documento_origen = any($1::int[])', idsDocs),
  pagos_programados: await tomar('select * from pago_programado where id_documento_origen = any($1::int[])', idsDocs),
};
mkdirSync(carpetaRespaldo, { recursive: true });
const archivoRespaldo = join(carpetaRespaldo, `furs-limpieza-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
writeFileSync(archivoRespaldo, JSON.stringify(respaldo, null, 1));
console.log('Respaldo guardado en', archivoRespaldo, '(los archivos adjuntos de cotizaciones no entran en el respaldo)');

// 4) Un FUR a la vez, cada uno en su punto de control.
const hechos = [];
await db.query('begin');
for (const f of libres) {
  await db.query('savepoint fur');
  try {
    const docs = await docsDeFur(f.id);
    if (docs.length) {
      await db.query('delete from pago where id_documento_origen = any($1::int[])', [docs]);
      await db.query('delete from pago_programado where id_documento_origen = any($1::int[])', [docs]);
      if (incluirVal) {
        await db.query('delete from valorizacion where id_contrato in (select id from contrato_valorizacion where id_documento_origen = any($1::int[]))', [docs]); // líneas y deductivos de la cuota en cascada
        await db.query('delete from deductivo_proveedor where id_documento_origen = any($1::int[])', [docs]);
      }
      if (incluirAlm) {
        const alm = await docsAlmacenDe(docs);
        if (alm.length) {
          const prods = (await db.query('select distinct id_producto from almacen_kardex where id_documento = any($1::int[])', [alm])).rows.map((x) => x.id_producto);
          await db.query('delete from almacen_kardex where id_documento = any($1::int[])', [alm]);
          await db.query('delete from almacen_documento where id = any($1::int[])', [alm]); // su detalle en cascada
          for (const prod of prods) {
            const { rows: [{ n }] } = await db.query('select count(*)::int n from almacen_kardex where id_producto = $1', [prod]);
            if (n === 0) {
              await db.query('update producto set stock = 0, costo_promedio = 0 where id = $1', [prod]);
              await db.query('delete from stock_almacen where id_producto = $1', [prod]);
            }
          }
        }
      }
      await db.query('delete from "ordenCompraDetalle" where id_orden_compra = any($1::int[])', [docs]);
      await db.query('delete from "documentosOrigen" where id = any($1::int[])', [docs]); // comprobantes, repartos, etc. en cascada
    }
    const cots = (await db.query('select id from cotizacion where id_requerimiento = $1', [f.id])).rows.map((x) => x.id);
    await db.query('update requerimiento set id_cotizacion_ganadora = null where id = $1', [f.id]);
    await db.query('delete from cotizacion where id_requerimiento = $1', [f.id]); // detalle y archivos en cascada
    await db.query('delete from requerimiento where id = $1', [f.id]); // detalle y eventos en cascada
    await db.query('release savepoint fur');
    hechos.push({ f, cots });
    console.log(`✔ FUR ${f.numero} (${f.solicitante}) borrado.`);
  } catch (e) {
    await db.query('rollback to savepoint fur');
    console.log(`✖ FUR ${f.numero} NO se borró y quedó intacto: ${e.message}`);
  }
}
await db.query('commit');

// 5) Archivos adjuntos de las cotizaciones borradas.
let carpetas = 0;
for (const { cots } of hechos) {
  for (const id of cots) {
    const ruta = resolve(UPLOADS_ROOT, 'compras', 'cotizaciones', String(id));
    if (!ruta.startsWith(UPLOADS_ROOT)) continue;
    await rm(ruta, { recursive: true, force: true });
    carpetas++;
  }
}
console.log(`FUR borrados: ${hechos.length} de ${libres.length}. Carpetas de cotizaciones revisadas: ${carpetas}.`);
await salir(0);
