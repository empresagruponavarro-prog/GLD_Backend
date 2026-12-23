// Crea un centro de costos TAMBO (empresa RAD 415, principal «TIENDAS TAMBO RAD 415») si no existe, y muestra su id.
//   node scripts/crear-cc-tambo.js "TAMBO NOMBRE"            → simulación
//   node scripts/crear-cc-tambo.js "TAMBO NOMBRE" --aplicar
import 'dotenv/config';
import pg from 'pg';
const APLICAR = process.argv.includes('--aplicar');
const nombre = process.argv.slice(2).find((a) => !a.startsWith('--'))?.trim().toUpperCase();
if (!nombre) throw new Error('Uso: node scripts/crear-cc-tambo.js "TAMBO NOMBRE" [--aplicar]');
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();
const q = async (s, p = []) => (await db.query(s, p)).rows;
await db.query('BEGIN');
try {
  const [pr] = await q(`select id, id_empresa from centro_costos_principal where descripcion='TIENDAS TAMBO RAD 415'`);
  if (!pr) throw new Error('No existe el principal «TIENDAS TAMBO RAD 415»');
  const [ya] = await q('select id from "CentroCostos" where upper(centro_costo)=$1', [nombre]);
  if (ya) throw new Error(`Ya existe «${nombre}» (id ${ya.id})`);
  const [an] = await q(`select id from anexos where upper("Anexo")='TIENDAS TAMBO S.A.C.' order by id limit 1`);
  if (!an) throw new Error('No existe el anexo TIENDAS TAMBO S.A.C.');
  const [cc] = await q(
    `insert into "CentroCostos" (periodo, cod_cliente, id_centro_costos_principal, centro_costo, estado, presupuesto_estado, id_empresa, id_anexo, id_tipo_proyecto, id_tipo_obra)
     values (2026,'TIENDAS TAMBO S.A.C.',$1,$2,'ABIERTO',null,$3,$4,1,1) returning id`, [pr.id, nombre, pr.id_empresa, an.id]);
  console.log({ id: cc.id, centro_costo: nombre });
  await db.query(APLICAR ? 'COMMIT' : 'ROLLBACK');
  console.log(APLICAR ? 'APLICADO.' : 'SIMULACIÓN: se revirtió. Agrega --aplicar.');
} catch (e) { await db.query('ROLLBACK').catch(() => {}); console.error('ERROR:', e.message); process.exitCode = 1; } finally { await db.end(); }
