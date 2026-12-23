// Resumen de solo lectura de un presupuesto: estado, ítems, costo Base y Meta, y cuántos ítems tienen precio Meta y P.U. Base modificado.
//   node scripts/resumen-presupuesto.js PPTO-2026-414
import 'dotenv/config';
import pg from 'pg';
const id = process.argv[2];
if (!id) throw new Error('Uso: node scripts/resumen-presupuesto.js <IdPresupuesto>');
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();
const col = (await db.query(`select 1 from information_schema.columns where table_name='ppto_DetalleItems' and column_name='CostoUnitarioBaseMod'`)).rowCount > 0;
console.table((await db.query(`select "IdPresupuesto" id, estado_ppto estado, "CostoDirecto" costo_directo, "CostoDirectoMeta" meta, "FechaCreacion"::text creado, "Usuario" usuario from "ppto_Principal" where "IdPresupuesto"=$1`, [id])).rows);
console.table((await db.query(`select count(*)::int items, count("CostoUnitarioMeta")::int con_meta, ${col ? `count("CostoUnitarioBaseMod")::int con_base_mod,` : ''} count(distinct id_detalle_categoria)::int subpartidas from "ppto_DetalleItems" where "IdPresupuesto"=$1`, [id])).rows);
console.log(col ? '' : '(esta base NO tiene la columna CostoUnitarioBaseMod: falta aplicar la migración)');
await db.end();
