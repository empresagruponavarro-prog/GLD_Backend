// Lista (solo lectura) los comprobantes y números de operación de caja chica que ya están repetidos en la base.
//   node scripts/caja-repetidos.js
import 'dotenv/config';
import pg from 'pg';
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();
const detalle = `
  select g.id, g.id_fondo, g.fecha::text fecha, g.monto::float monto, g.comprobante, g.nro_operacion, g.proveedor_ruc ruc,
         coalesce(a."Anexo", 'Trabajador ' || f.id_trabajador::text) responsable
    from caja_gasto g join caja_fondo f on f.id = g.id_fondo left join anexos a on a.id = f.id_trabajador`;
const comp = (await db.query(`${detalle}
   where g.comprobante is not null and upper(g.comprobante) in
         (select upper(comprobante) from caja_gasto where comprobante is not null group by 1 having count(*) > 1)
   order by upper(g.comprobante), g.id`)).rows;
console.log('\nCOMPROBANTES REPETIDOS:', comp.length ? '' : 'ninguno');
if (comp.length) console.table(comp);
const op = (await db.query(`${detalle}
   where g.nro_operacion is not null and upper(replace(g.nro_operacion, ' ', '')) in
         (select upper(replace(nro_operacion, ' ', '')) from caja_gasto where nro_operacion is not null group by 1 having count(*) > 1)
   order by upper(replace(g.nro_operacion, ' ', '')), g.id`)).rows;
console.log('\nNÚMEROS DE OPERACIÓN REPETIDOS:', op.length ? '' : 'ninguno');
if (op.length) console.table(op);
await db.end();
