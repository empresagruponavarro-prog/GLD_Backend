// Busca centros de costos por nombre y muestra su id, estado y si ya tienen presupuesto (solo lectura).
//   node scripts/buscar-centro-costo.js PACASMAYO
//   node scripts/buscar-centro-costo.js "LEONCIO PRADO"
import 'dotenv/config';
import pg from 'pg';

const texto = process.argv.slice(2).join(' ').trim();
if (!texto) throw new Error('Indica parte del nombre del centro de costos');
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();
console.table(
  (
    await db.query(
      `select c.id, c.centro_costo, c.estado, c.id_empresa empresa, c.periodo,
              (select string_agg(p."IdPresupuesto" || ' (' || p.estado_ppto || ')', ', ') from "ppto_Principal" p where p.id_centro_costo = c.id) presupuestos
         from "CentroCostos" c where c.centro_costo ilike $1 order by c.id`,
      [`%${texto}%`],
    )
  ).rows,
);
await db.end();
