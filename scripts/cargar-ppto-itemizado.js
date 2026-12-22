// Crea el PRESUPUESTO BASE de un centro de costos a partir de un itemizado (datos JSON) — una transacción.
// Réplica del flujo "crear presupuesto + aplicar plantilla" de la aplicación, pero con los precios del itemizado:
//   Base = precio unitario del itemizado (costo directo del contrato); el Meta queda igual al Base hasta que se cargue (plan 11).
// - Las partidas con el mismo nombre dentro de una fase se juntan en una sola (la pantalla no admite repetidas).
// - Partidas: se reusan por nombre (ppto_FasesCategorias de esa fase); si no existen se crean.
// - Productos: se reusan por descripción; si no existen se crean como SERVICIO SRV-TMB-nnnn.
// - Gastos generales 12 % (otro con --gg=8), IGV 18 %, sin viáticos (como el itemizado).
//
//   node scripts/cargar-ppto-itemizado.js <datos.json> <idCentroCosto>            → simulación (revierte)
//   node scripts/cargar-ppto-itemizado.js <datos.json> <idCentroCosto> --aplicar  → crea el presupuesto
//   (opcional) --gg=8  → gastos generales al 8 %
//   (opcional) --separar-repetidas  → las partidas con el mismo nombre NO se juntan: cada una queda con su propia entrada del catálogo (mismo nombre)
//   (opcional) --viaticos=8000  → viáticos en soles (provincias fuera de Lima; el itemizado los trae en su RESUMEN)
import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const APLICAR = process.argv.includes('--aplicar');
const SEPARAR = process.argv.includes('--separar-repetidas');
const [archivo, idCcTxt] = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const ID_CC = Number(idCcTxt);
if (!archivo || !Number.isInteger(ID_CC)) throw new Error('Uso: node scripts/cargar-ppto-itemizado.js <datos.json> <idCentroCosto> [--aplicar]');
const ggArg = process.argv.find((a) => a.startsWith('--gg='));
const viaArg = process.argv.find((a) => a.startsWith('--viaticos='));
const VIATICOS = viaArg ? Number(viaArg.slice(11)) : 0;
const GG_PCT = ggArg ? Number(ggArg.slice(5)) : 12; // gastos generales en % (el itemizado dice cuál: 12 por defecto)
const aqui = path.dirname(fileURLToPath(import.meta.url));
const datos = JSON.parse(fs.readFileSync(path.resolve(aqui, archivo), 'utf-8'));
const norm = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ').trim().toUpperCase();
const r2 = (n) => Math.round(n * 100) / 100;
const UM = { UND: 'und', UNID: 'und', UNI: 'und', 'UN.': 'und', 'UNID.': 'und', GLB: 'glb', ML: 'ml', M2: 'm2', M3: 'm3', MES: 'mes', PTO: 'pto', KG: 'KG' };
const CATEGORIA_DEFECTO = 10; // 1. CD - CIVIL (como el cargador de plantillas)

const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
await db.query('BEGIN');
try {
  const [cc] = await q('select * from "CentroCostos" where id=$1', [ID_CC]);
  if (!cc) throw new Error(`No existe el centro de costos ${ID_CC}`);
  for (const f of datos.fases) if (!(await q('select 1 from "ppto_Fases" where "IdpptoFase"=$1', [f.IdpptoFase])).length) throw new Error(`La fase ${f.IdpptoFase} (${f.nombre ?? f.hoja}) no existe en esta base`);
  // Un presupuesto VACÍO (sin ningún ítem) creado a mano para este centro de costos se descarta y se reemplaza por el del itemizado.
  for (const v of await q(`select "IdPresupuesto" id from "ppto_Principal" where id_centro_costo=$1 and estado_ppto <> 'ANULADO'`, [ID_CC])) {
    const [{ n }] = await q(`select count(*)::int n from "ppto_DetalleItems" where "IdPresupuesto"=$1`, [v.id]);
    if (n > 0) continue;
    await db.query(`delete from "ppto_DetalleFasesCate" where "IdPresupuesto"=$1`, [v.id]);
    await db.query(`delete from "ppto_DetalleFases" where "IdPresupuesto"=$1`, [v.id]);
    await db.query(`delete from "ppto_Principal_Historial" where "IdPresupuesto"=$1`, [v.id]);
    await db.query(`delete from "ppto_Principal" where "IdPresupuesto"=$1`, [v.id]);
    console.log(`(se descartó el presupuesto vacío ${v.id}; se crea uno nuevo con el itemizado)`);
  }
  const ya = await q(`select "IdPresupuesto" from "ppto_Principal" where id_centro_costo=$1 and estado_ppto <> 'ANULADO'`, [ID_CC]);
  if (ya.length) throw new Error(`El centro de costos ${ID_CC} ya tiene presupuesto (${ya.map((x) => x.IdPresupuesto).join(', ')}). No se crea otro.`);

  // Juntar partidas repetidas dentro de cada fase
  const fases = datos.fases.map((f) => {
    const por = new Map();
    const veces = new Map();
    for (const s of f.secciones) {
      let k = norm(s.nombre);
      if (SEPARAR) { const n = (veces.get(k) ?? 0) + 1; veces.set(k, n); if (n > 1) k = `${k}#${n}`; }
      if (!por.has(k)) por.set(k, { nombre: s.nombre, clave: k, items: [] });
      por.get(k).items.push(...s.items);
    }
    return { IdpptoFase: f.IdpptoFase, hoja: f.hoja, secciones: [...por.values()] };
  });

  const unidades = new Map((await q('select id, simbolo from unidad_medida')).map((u) => [norm(u.simbolo), u.id]));
  const productos = new Map();
  for (const r of await q(`select id, descripcion from producto order by (codigo like 'SRV-TMB-%') desc, id`)) {
    const k = norm(r.descripcion);
    if (!productos.has(k)) productos.set(k, r.id);
  }
  let siguiente = Number((await q(`select max(substring(codigo from 9)::int) m from producto where codigo ~ '^SRV-TMB-[0-9]+$'`))[0].m ?? 1000);

  // Número de presupuesto
  const anio = new Date().getFullYear();
  const prefijo = `PPTO-${anio}-`;
  const maxNum = (await q(`select max(nullif(regexp_replace("IdPresupuesto",'^.*-',''),'')::int) m from "ppto_Principal" where "IdPresupuesto" like $1 and "IdPresupuesto" ~ '-[0-9]+$'`, [`${prefijo}%`]))[0].m ?? 0;
  const idPpto = `${prefijo}${String(Number(maxNum) + 1).padStart(3, '0')}`;

  const costoDirecto = r2(fases.reduce((a, f) => a + f.secciones.reduce((b, s) => b + s.items.reduce((c, it) => c + r2(it.cantidad * it.precio), 0), 0), 0));
  const gg = r2((costoDirecto * GG_PCT) / 100);
  const subTotal = r2(costoDirecto + gg + VIATICOS);
  const igv = r2(subTotal * 0.18);
  const total = r2(subTotal + igv);
  const ahora = new Date().toISOString();
  const usuario = 'SISTEMA_CARGA';

  await db.query(
    `insert into "ppto_Principal" ("IdPresupuesto",periodo,"Version","CodigoAnexo","TipoPpto","Proyecto","Concepto","CodCentroCtoPrincipal","CodCentroCto","FechaRequerimiento","FechaEntrega",
       "CostoDirecto","GGPorcentaje","GastosGenerales","UtiliPorcentaje","Utilidad","Viaticos","DsctoComercial","SubTotalSinIGV","IGV","Total","Estado","Usuario","FechaCreacion",
       id_empresa,id_centro_costo,estado_ppto,numero_version)
     values ($1,$2,'V1',$3,'Principal',$4,'PPTO CONTRACTUAL',null,'',$5,'',$6,$7,$8,0,0,$16,0,$9,$10,$11,'PENDIENTE',$12,$13,$14,$15,'EN_DESARROLLO',1)`,
    [idPpto, Number(cc.periodo), cc.cod_cliente, cc.centro_costo, ahora.slice(0, 10), costoDirecto, GG_PCT, gg, subTotal, igv, total, usuario, ahora, cc.id_empresa, ID_CC, VIATICOS],
  );
  await db.query(`insert into "ppto_Principal_Historial" ("IdPresupuesto","IdPresupuestoVersion","NumVersion") values ($1,$2,'1')`, [idPpto, `${idPpto}-V1`]).catch(() => null);

  const stamp = Date.now();
  const stats = { fases: 0, partidasNuevasCatalogo: 0, subpartidas: 0, items: 0, prodNuevos: 0, prodReusados: 0 };
  let contFc = 0;
  for (const [i, fase] of fases.entries()) {
    const idDetalle = `DF-${stamp}-${i}`;
    await db.query(
      `insert into "ppto_DetalleFases" ("IdPresupuesto","IdPresupuestoDetalle","CodCentroCto","IdpptoFase","CostoDirecto","Usuario","FechaCreacion",id_empresa,id_centro_costo) values ($1,$2,'',$3,0,$4,$5,$6,$7)`,
      [idPpto, idDetalle, fase.IdpptoFase, usuario, ahora, cc.id_empresa, ID_CC],
    );
    stats.fases++;
    const existentes = new Map();
    for (const r of await q('select "IdpptoFaseCategoria" id, "Descripcion" d from "ppto_FasesCategorias" where "IdpptoFase"=$1 order by id', [fase.IdpptoFase])) if (!existentes.has(norm(r.d))) existentes.set(norm(r.d), r.id);
    let sumaFase = 0;
    for (const [j, sec] of fase.secciones.entries()) {
      let idFc = sec.clave?.includes('#') ? null : existentes.get(norm(sec.nombre));
      if (!idFc) {
        idFc = `FC-${String(Date.now() % 1000000).padStart(6, '0')}-${++contFc}`;
        await db.query('insert into "ppto_FasesCategorias" ("IdpptoFaseCategoria","IdpptoFase","Descripcion") values ($1,$2,$3)', [idFc, fase.IdpptoFase, sec.nombre.toUpperCase()]);
        if (!sec.clave?.includes('#')) existentes.set(norm(sec.nombre), idFc);
        stats.partidasNuevasCatalogo++;
      }
      const sumaSec = r2(sec.items.reduce((a, it) => a + r2(it.cantidad * it.precio), 0));
      const [cat] = await q(
        `insert into "ppto_DetalleFasesCate" ("IdPresupuestoDetalleCategoria","IdPresupuestoDetalle","IdPresupuesto","IdpptoFase","IdpptoFaseCategoria",id_empresa,"CodCentroCto",id_centro_costo,"CostoDirecto","Usuario","FechaCreacion")
         values ($1,$2,$3,$4,$5,$6,'',$7,$8,$9,$10) returning id`,
        [`DFC-${stamp}-${i}-${j}`, idDetalle, idPpto, fase.IdpptoFase, idFc, cc.id_empresa, ID_CC, sumaSec, usuario, ahora],
      );
      stats.subpartidas++;
      sumaFase += sumaSec;
      for (const [k, it] of sec.items.entries()) {
        const idUm = unidades.get(norm(UM[norm(it.um)] ?? it.um));
        if (!idUm) throw new Error(`Unidad sin equivalencia "${it.um}" (fila ${it.fila}, ${fase.hoja})`);
        const clave = norm(it.descripcion);
        let idProd = productos.get(clave);
        if (idProd) stats.prodReusados++;
        else {
          [{ id: idProd }] = await q(
            `insert into producto (codigo, descripcion, id_categoria, id_unidad_medida, tipo_producto, clase_inventario) values ($1,$2,$3,$4,'SERVICIO','CONSUMIBLE') returning id`,
            [`SRV-TMB-${++siguiente}`, it.descripcion.toUpperCase(), CATEGORIA_DEFECTO, idUm],
          );
          productos.set(clave, idProd);
          stats.prodNuevos++;
        }
        const total_ = r2(it.cantidad * it.precio);
        await db.query(
          `insert into "ppto_DetalleItems" (id_detalle_categoria,"IdPresupuesto",id_producto,id_unidad_medida,"Item","Cantidad","CostoUnitario","PrecioVenta","CostoTotal","VentaTotal","Orden","CostoTotalMeta")
           values ($1,$2,$3,$4,$5,$6,$7,$7,$8,$8,$9,$8)`,
          [cat.id, idPpto, idProd, idUm, it.item, it.cantidad, it.precio, total_, k],
        );
        stats.items++;
      }
    }
    await db.query('update "ppto_DetalleFases" set "CostoDirecto"=$1 where "IdPresupuestoDetalle"=$2', [r2(sumaFase), idDetalle]);
  }

  // Meta (plan 11): sin precios Meta propios, el Meta es igual al Base en subfases, fases y presupuesto.
  await db.query(`update "ppto_DetalleFasesCate" c set "CostoDirectoMeta"=s.t from (select id_detalle_categoria id, sum("CostoTotalMeta") t from "ppto_DetalleItems" where "IdPresupuesto"=$1 group by 1) s where c.id=s.id and c."IdPresupuesto"=$1`, [idPpto]);
  await db.query(`update "ppto_DetalleFases" f set "CostoDirectoMeta"=s.t from (select "IdPresupuestoDetalle" d, sum(coalesce("CostoDirectoMeta","CostoDirecto",0)) t from "ppto_DetalleFasesCate" where "IdPresupuesto"=$1 group by 1) s where f."IdPresupuestoDetalle"=s.d and f."IdPresupuesto"=$1`, [idPpto]);
  await db.query(`update "ppto_Principal" p set "CostoDirectoMeta"=s.t from (select sum(coalesce("CostoDirectoMeta","CostoDirecto",0)) t from "ppto_DetalleFases" where "IdPresupuesto"=$1) s where p."IdPresupuesto"=$1`, [idPpto]);
  // El centro de costos muestra el monto y el estado de su presupuesto
  await db.query(`update "CentroCostos" set presupuesto_monto=$1, presupuesto_costo_directo=$1, presupuesto_estado='En_Desarrollo' where id=$2`, [costoDirecto, ID_CC]);

  console.log({ presupuesto: idPpto, centroCosto: `${cc.id} ${cc.centro_costo}`, ...stats });
  console.log({ costoDirecto, gastosGenerales12: gg, subTotal, igv, total });
  console.table(await q(
    `select f."IdpptoFase" fase, count(distinct c.id) subpartidas, count(i.id) items, sum(i."CostoTotal") costo, sum(i."CostoTotalMeta") meta from "ppto_DetalleFases" f join "ppto_DetalleFasesCate" c on c."IdPresupuestoDetalle"=f."IdPresupuestoDetalle" left join "ppto_DetalleItems" i on i.id_detalle_categoria=c.id where f."IdPresupuesto"=$1 group by 1`, [idPpto]));
  await db.query(APLICAR ? 'COMMIT' : 'ROLLBACK');
  console.log(APLICAR ? '\nAPLICADO.' : '\nSIMULACIÓN: se revirtió. Agrega --aplicar.');
} catch (e) {
  await db.query('ROLLBACK').catch(() => {});
  console.error('ERROR:', e.message);
  process.exitCode = 1;
} finally {
  await db.end();
}
