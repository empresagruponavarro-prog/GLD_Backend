// Deshace las ADJUDICACIONES de un presupuesto en Procura: borra los FUR y las órdenes (OC/OS) que nacieron al confirmar los ganadores
// (con lo que cuelga de ellos) y deja el presupuesto y sus paquetes como antes de confirmar. Las cotizaciones de los paquetes se conservan.
//
//   node scripts/reiniciar-procura.js <IdPresupuesto>            → simulación: muestra qué se borraría (revierte)
//   node scripts/reiniciar-procura.js <IdPresupuesto> --aplicar  → lo hace de verdad (una sola transacción)
//   --forzar  → sigue aunque las órdenes ya tengan pagos, recepciones de almacén o valorizaciones (se pierden con ellas): usar solo si son de prueba
//
// Ejemplo: node scripts/reiniciar-procura.js PPTO-2026-397
import 'dotenv/config';
import pg from 'pg';

const COD = process.argv.slice(2).find((a) => !a.startsWith('--'));
const APLICAR = process.argv.includes('--aplicar');
const FORZAR = process.argv.includes('--forzar');
if (!COD) throw new Error('Indica el presupuesto, por ejemplo PPTO-2026-397');
/** Tablas que indican que la orden ya se movió de verdad (plata, almacén, valorización): no se borran sin --forzar. */
// (el contrato de valorización vacío nace solo con cada orden de servicio: no cuenta; si ya tuvo valorizaciones, sí aparecen en `valorizacion`)
const PROTEGIDAS = /^(pago|pago_programado|almacen|valorizacion|deductivo_proveedor)/;

const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();
const q = async (sql, p = []) => (await db.query(sql, p)).rows;

const fks = await q(`select k.conrelid::regclass::text hija, a.attname col, k.confrelid::regclass::text padre, k.confdeltype del
                       from pg_constraint k join pg_attribute a on a.attrelid=k.conrelid and a.attnum=any(k.conkey)
                      where k.contype='f' and array_length(k.conkey,1)=1`);
const hijosDe = new Map();
for (const f of fks) (hijosDe.get(f.padre) ?? hijosDe.set(f.padre, []).get(f.padre)).push(f);
const pk = new Map((await q(`select i.indrelid::regclass::text t, a.attname c from pg_index i join pg_attribute a on a.attrelid=i.indrelid and a.attnum=any(i.indkey) where i.indisprimary and array_length(i.indkey,1)=1`)).map((r) => [r.t, r.c]));

await db.query('BEGIN');
try {
  const [ppto] = await q(`select id, "IdPresupuesto" cod, estado_ppto from "ppto_Principal" where "IdPresupuesto"=$1`, [COD]);
  if (!ppto) throw new Error(`No existe el presupuesto ${COD}`);
  const paquetes = (await q('select id from ppto_paquete where id_presupuesto=$1', [ppto.id])).map((r) => r.id);
  console.log(`Presupuesto ${COD} (${ppto.estado_ppto}): ${paquetes.length} paquete(s)`);
  if (!paquetes.length) throw new Error('No tiene paquetes: no hay nada que deshacer');

  const furs = (await q('select id from requerimiento where id_ppto_paquete = any($1)', [paquetes])).map((r) => r.id);
  const docs = (await q(`select id from "documentosOrigen" where id_ppto_paquete = any($1) or id_requerimiento = any($2)`, [paquetes, furs.length ? furs : [0]])).map((r) => r.id);
  console.log(`FUR generados: ${furs.length} · órdenes/documentos generados: ${docs.length}`);
  const adjudicados = (await q(`select count(*)::int n from "ppto_DetalleItems" where "IdPresupuesto"=$1 and (adjudicado_por is not null or id_ppto_cot_detalle_ganadora is not null)`, [COD]))[0].n;
  console.log(`Ítems adjudicados: ${adjudicados}`);

  // Todo lo que cuelga de los FUR y de las órdenes (hijos primero), siguiendo las llaves foráneas.
  const resumen = new Map();
  const visitados = new Set();
  const suma = (tabla, ids) => { const s = resumen.get(tabla) ?? new Set(); ids.forEach((i) => s.add(i)); resumen.set(tabla, s); };
  async function recolectar(tabla, ids) {
    for (const f of hijosDe.get(tabla) ?? []) {
      if (!pk.has(f.hija)) continue;
      const clave = `${f.hija}.${f.col}.${tabla}`;
      const filas = (await q(`select "${pk.get(f.hija)}" id from ${f.hija} where "${f.col}" = any($1)`, [[...ids]])).map((r) => r.id);
      if (!filas.length || visitados.has(clave)) continue;
      visitados.add(clave);
      await recolectar(f.hija, new Set(filas));
      suma(f.hija, filas);
    }
  }
  if (furs.length) { await recolectar('requerimiento', new Set(furs)); suma('requerimiento', furs); }
  if (docs.length) { await recolectar('"documentosOrigen"', new Set(docs)); suma('"documentosOrigen"', docs); }
  console.table([...resumen].map(([t, s]) => ({ tabla: t, filas: s.size })));

  const peligro = [...resumen].filter(([t, s]) => PROTEGIDAS.test(t.replace(/"/g, '')) && s.size > 0).map(([t, s]) => `${t} (${s.size})`);
  if (peligro.length && !FORZAR) {
    throw new Error(`Las órdenes ya tienen movimiento real: ${peligro.join(', ')}. No se borra nada. Si son de prueba, repite con --forzar.`);
  }

  // Orden de borrado: una tabla hija siempre antes que la tabla de la que depende.
  const dependeDe = (t) => new Set(fks.filter((f) => f.hija === t && f.padre !== t && resumen.has(f.padre)).map((f) => f.padre));
  const orden = [];
  const pendientes = new Set(resumen.keys());
  while (pendientes.size) {
    const libre = [...pendientes].find((t) => ![...pendientes].some((o) => o !== t && dependeDe(o).has(t)));
    if (!libre) {
      const rompible = await q(`select k.conrelid::regclass::text hija, a.attname col, k.confrelid::regclass::text padre from pg_constraint k join pg_attribute a on a.attrelid=k.conrelid and a.attnum=any(k.conkey) where k.contype='f' and array_length(k.conkey,1)=1 and not a.attnotnull`);
      const f = rompible.find((x) => pendientes.has(x.hija) && pendientes.has(x.padre) && x.hija !== x.padre);
      if (!f) throw new Error('Dependencia circular entre: ' + [...pendientes].join(', '));
      await db.query(`update ${f.hija} set "${f.col}" = null where "${pk.get(f.hija)}" = any($1)`, [[...resumen.get(f.hija)]]);
      console.log(`(se quitó la referencia ${f.hija}.${f.col} para poder borrar)`);
      const i = fks.findIndex((x) => x.hija === f.hija && x.col === f.col && x.padre === f.padre);
      if (i >= 0) fks.splice(i, 1);
      continue;
    }
    orden.push(libre);
    pendientes.delete(libre);
  }
  let borradas = 0;
  for (const t of orden) borradas += (await db.query(`delete from ${t} where "${pk.get(t)}" = any($1)`, [[...resumen.get(t)]])).rowCount ?? 0;

  // El presupuesto y los paquetes vuelven a «sin adjudicar»
  const a = await db.query(
    `update "ppto_DetalleItems" set adjudicado_por=null, fecha_adjudicacion=null, comentario_adjudicacion=null, id_ppto_cot_detalle_ganadora=null
      where "IdPresupuesto"=$1 and (adjudicado_por is not null or fecha_adjudicacion is not null or id_ppto_cot_detalle_ganadora is not null)`, [COD]);
  const p = await db.query(
    `update ppto_paquete set confirmado_por=null, confirmado_en=null, id_cotizacion_propuesta=null, propuesto_por=null, propuesto_en=null, comentario_propuesta=null,
            observado_por=null, observado_en=null, motivo_observacion=null, updated_at=now() where id_presupuesto=$1`, [ppto.id]);
  console.log(`Filas borradas: ${borradas} · ítems sin adjudicar: ${a.rowCount} · paquetes reiniciados: ${p.rowCount}`);

  const [{ n }] = await q(`select count(*)::int n from "ppto_DetalleItems" where "IdPresupuesto"=$1 and (adjudicado_por is not null or id_ppto_cot_detalle_ganadora is not null)`, [COD]);
  console.log('Ítems que siguen adjudicados:', n);
  await db.query(APLICAR ? 'COMMIT' : 'ROLLBACK');
  console.log(APLICAR ? '\nAPLICADO.' : '\nSIMULACIÓN: se revirtió. Agrega --aplicar.');
} catch (e) {
  await db.query('ROLLBACK').catch(() => {});
  console.error('ERROR:', e.message);
  process.exitCode = 1;
} finally {
  await db.end();
}
