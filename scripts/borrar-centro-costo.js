// Elimina un centro de costos y TODO lo que depende de él (requerimientos, documentos, obra, etc.), siguiendo las llaves foráneas.
// Hijos con ON DELETE CASCADE los borra la base; los que "restringen" o "ponen null" se borran aquí, a mano, empezando por los más profundos.
//
//   node scripts/borrar-centro-costo.js <id>            → simulación: muestra qué se borraría (revierte)
//   node scripts/borrar-centro-costo.js <id> --aplicar  → borra de verdad (una transacción)
import 'dotenv/config';
import pg from 'pg';

const ID = Number(process.argv.slice(2).find((a) => !a.startsWith('--')));
const APLICAR = process.argv.includes('--aplicar');
if (!Number.isInteger(ID)) throw new Error('Indica el id del centro de costos');

const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();
const q = async (sql, p = []) => (await db.query(sql, p)).rows;

// FK de cada tabla: (tabla hija, columna hija) -> tabla padre
const fks = await q(`select k.conrelid::regclass::text hija, a.attname col, k.confrelid::regclass::text padre, k.confdeltype del
                       from pg_constraint k join pg_attribute a on a.attrelid=k.conrelid and a.attnum=any(k.conkey)
                      where k.contype='f' and array_length(k.conkey,1)=1`);
const hijosDe = new Map();
for (const f of fks) (hijosDe.get(f.padre) ?? hijosDe.set(f.padre, []).get(f.padre)).push(f);
const pk = new Map((await q(`select i.indrelid::regclass::text t, a.attname c from pg_index i join pg_attribute a on a.attrelid=i.indrelid and a.attnum=any(i.indkey) where i.indisprimary and array_length(i.indkey,1)=1`)).map((r) => [r.t, r.c]));

await db.query('BEGIN');
try {
  // plan: orden de borrado (hijos primero). Cada paso: tabla + condición "col in (ids del padre)"
  const plan = []; // { tabla, col, ids:Set }
  const visitados = new Set();
  async function recolectar(tabla, ids) {
    for (const f of hijosDe.get(tabla) ?? []) {
      if (!pk.has(f.hija)) continue;
      const clave = `${f.hija}.${f.col}.${tabla}`;
      const pkHija = pk.get(f.hija);
      const filas = (await q(`select "${pkHija}" id from ${f.hija} where "${f.col}" = any($1)`, [[...ids]])).map((r) => r.id);
      if (!filas.length) continue;
      if (visitados.has(clave)) continue;
      visitados.add(clave);
      await recolectar(f.hija, new Set(filas));
      plan.push({ tabla: f.hija, pk: pkHija, ids: new Set(filas), via: `${f.col} → ${tabla}`, del: f.del });
    }
  }
  const [cc] = await q('select * from "CentroCostos" where id=$1', [ID]);
  if (!cc) throw new Error(`No existe el centro de costos ${ID}`);
  console.log(`Centro de costos ${ID}: ${cc.centro_costo} (estado ${cc.estado}, periodo ${cc.periodo}, creado/inicio ${cc.fecha_inicio?.toISOString?.().slice(0, 10)})`);
  await recolectar('"CentroCostos"', new Set([ID]));
  // quitar duplicados: una misma fila puede llegar por dos caminos
  const resumen = new Map();
  for (const p of plan) { const k = p.tabla; const s = resumen.get(k) ?? new Set(); p.ids.forEach((i) => s.add(i)); resumen.set(k, s); }
  console.table([...resumen].map(([t, s]) => ({ tabla: t, filas: s.size })));
  // ejecutar: una tabla hija siempre se borra antes que la tabla de la que depende (orden topológico por llaves foráneas)
  const tablas = [...resumen.keys()];
  const dependeDe = (t) => new Set(fks.filter((f) => f.hija === t && f.padre !== t && resumen.has(f.padre)).map((f) => f.padre));
  const orden = [];
  const pendientes = new Set(tablas);
  while (pendientes.size) {
    // se puede borrar una tabla cuando ninguna otra pendiente depende de ella
    const libre = [...pendientes].find((t) => ![...pendientes].some((o) => o !== t && dependeDe(o).has(t)));
    if (!libre) {
      // ciclo (p. ej. requerimiento.id_cotizacion_ganadora <-> cotizacion.id_requerimiento): se rompe poniendo en NULL la referencia opcional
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
  for (const t of orden) {
    const idsT = [...resumen.get(t)];
    const r = await db.query(`delete from ${t} where "${pk.get(t)}" = any($1)`, [idsT]);
    borradas += r.rowCount ?? 0;
  }
  await db.query('delete from "CentroCostos" where id=$1', [ID]);
  console.log(`Filas borradas en tablas hijas: ${borradas} (las de cascada pueden contarse aparte) + el centro de costos`);
  const quedan = await q('select count(*)::int n from "CentroCostos" where id=$1', [ID]);
  console.log('El centro de costos ya no existe:', quedan[0].n === 0);
  await db.query(APLICAR ? 'COMMIT' : 'ROLLBACK');
  console.log(APLICAR ? '\nAPLICADO.' : '\nSIMULACIÓN: se revirtió. Agrega --aplicar.');
} catch (e) {
  await db.query('ROLLBACK').catch(() => {});
  console.error('ERROR:', e.message);
  process.exitCode = 1;
} finally {
  await db.end();
}
