// Lista (solo lectura) los ítems de un presupuesto que NO tienen precio Meta propio (su Meta es igual al Base) y cuánto suman.
//   node scripts/items-sin-meta.js PPTO-2026-417
import 'dotenv/config';
import pg from 'pg';
const id = process.argv[2];
if (!id) throw new Error('Uso: node scripts/items-sin-meta.js <IdPresupuesto>');
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();
const filas = (await db.query(
  `select i."Item" item, left(p.descripcion,58) descripcion, i."Cantidad"::float cantidad, i."CostoUnitario"::float pu_base, i."CostoTotal"::float total_base
     from "ppto_DetalleItems" i join producto p on p.id=i.id_producto
    where i."IdPresupuesto"=$1 and i."CostoUnitarioMeta" is null and i."CostoTotal" > 0 order by i."CostoTotal" desc`, [id])).rows;
console.table(filas);
console.log('Ítems con Base > 0 sin Meta propio:', filas.length, '· suman (Base = su Meta):', filas.reduce((a, f) => a + f.total_base, 0).toFixed(2));
await db.end();
