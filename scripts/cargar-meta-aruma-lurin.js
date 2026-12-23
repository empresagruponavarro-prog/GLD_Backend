// Carga el META de ARUMA PLAZA CENTER LURÍN desde el Excel (hojas «Implementación - Aruma» y «Obra gruesa - Aruma») — una transacción.
// Crea: centro de costos + presupuesto en desarrollo (fases Implementación y Obra gruesa, una subpartida por sección del Excel) + los
// productos/servicios que no existan (SRV-ARU-nnnn, con la categoría de costo del Excel).
//   P.U. Base  = «PRECIO UNIT»      (el contrato)
//   P.U. Meta  = «PRECIO PROVEEDOR» (el 70 %)
// - Se cargan TODAS las líneas (las que no traen cantidad quedan en 0).
// - Líneas combinadas en el Excel (varias descripciones comparten UNA cantidad y UN precio): la primera lleva cantidad y precio, las demás van con 0.
// - Filas que son solo títulos (sin unidad ni precio) no se cargan.
// - Gastos generales 12 %, IGV 18 %, sin viáticos (como el resumen del Excel).
//
//   node scripts/cargar-meta-aruma-lurin.js "<archivo.xlsx>"            → simulación (revierte)
//   node scripts/cargar-meta-aruma-lurin.js "<archivo.xlsx>" --aplicar
import 'dotenv/config';
import { createRequire } from 'node:module';
import pg from 'pg';

const require = createRequire(import.meta.url);
const ExcelJS = require('exceljs');

const APLICAR = process.argv.includes('--aplicar');
const archivo = process.argv.slice(2).find((a) => !a.startsWith('--'));
if (!archivo) throw new Error('Uso: node scripts/cargar-meta-aruma-lurin.js "<archivo.xlsx>" [--aplicar]');

const NOMBRE_CC = 'ARUMA PLAZA CENTER LURIN';
const ID_PRINCIPAL = 17; // TIENDAS ARUMA RAD 415 (empresa 3)
const ID_ANEXO = 1485; // TIENDAS ARUMA S.A.C.
const FASES = [
  { hoja: 'Implementación - Aruma', fase: 'f1b8eb49', nombre: 'IMPLEMENTACION', ultimaFila: 277 },
  { hoja: 'Obra gruesa - Aruma', fase: 'ce9285bc', nombre: 'OBRA GRUESA', ultimaFila: 140 },
];
const GG_PCT = 12;
const norm = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Za-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim().toUpperCase();
const r2 = (n) => Math.round(n * 100) / 100;
const UM = { UND: 'und', UNID: 'und', UNI: 'und', UN: 'und', GLB: 'glb', ML: 'ml', M2: 'm2', M3: 'm3', MES: 'mes', DIA: 'dia', PTO: 'pto', 'PTO DE CAJA': 'pto', KG: 'KG' };
const val = (x) => {
  if (x && typeof x === 'object') {
    if (x.richText) return x.richText.map((r) => r.text).join('');
    if ('result' in x) return x.result;
    return x.text ?? null;
  }
  return x;
};

// ---------- 1) Leer el Excel ----------
const wb = new ExcelJS.Workbook();
await wb.xlsx.readFile(archivo);
const fases = FASES.map((f) => {
  const ws = wb.getWorksheet(f.hoja);
  if (!ws) throw new Error(`No existe la hoja «${f.hoja}»`);
  const secciones = [];
  let sec = null;
  ws.eachRow((row, i) => {
    if (i === 1 || i > f.ultimaFila) return;
    const c5 = row.getCell(5);
    const combinada = c5.isMerged && c5.master.address !== c5.address;
    const [item, cat, desc, um, cant, pu, , pp] = [1, 2, 3, 4, 5, 6, 7, 8].map((k) => val(row.getCell(k).value));
    if (!desc) return;
    const num = Number(item);
    const esTitulo = !um && !pu && !cant;
    if (esTitulo && Number.isInteger(num) && item !== '') {
      sec = { nombre: String(desc).trim(), numero: item, items: [] };
      secciones.push(sec);
      return;
    }
    if (esTitulo || !sec) return; // subtítulo sin datos
    if (!um) throw new Error(`Fila ${i} de ${f.hoja} sin unidad`);
    sec.items.push({
      fila: i,
      item: item == null ? '' : Number(item).toFixed(2),
      descripcion: String(desc).trim().replace(/\s+/g, ' '),
      um: String(um).trim(),
      categoria: cat ? String(cat).trim() : null,
      cantidad: combinada ? 0 : Number(cant) || 0,
      pu: combinada ? 0 : Number(pu) || 0,
      pp: combinada ? 0 : Number(pp) || 0,
    });
  });
  // secciones con el mismo nombre (p. ej. dos «VARIOS»): la pantalla no admite repetidas, la segunda en adelante lleva su número entre paréntesis
  const vistos = new Map();
  for (const s of secciones) {
    const n = (vistos.get(norm(s.nombre)) ?? 0) + 1;
    vistos.set(norm(s.nombre), n);
    s.clave = n > 1 ? `${norm(s.nombre)}#${n}` : norm(s.nombre);
  }
  const por = new Map(secciones.map((s) => [s.clave, s]));
  return { ...f, secciones: [...por.values()] };
});
const totBase = (f) => f.secciones.reduce((a, s) => a + s.items.reduce((b, it) => b + r2(it.cantidad * it.pu), 0), 0);
for (const f of fases) console.log(f.nombre, '→', f.secciones.length, 'partidas,', f.secciones.reduce((a, s) => a + s.items.length, 0), 'líneas, base', r2(totBase(f)));

// ---------- 2) Cargar ----------
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
await db.query('BEGIN');
try {
  const [principal] = await q('select * from centro_costos_principal where id=$1', [ID_PRINCIPAL]);
  if (!principal) throw new Error('No existe el centro de costos principal');
  for (const f of FASES) if (!(await q('select 1 from "ppto_Fases" where "IdpptoFase"=$1 and id_centro_costos_principal=$2', [f.fase, ID_PRINCIPAL])).length) throw new Error(`La fase ${f.nombre} (${f.fase}) no existe en este servidor para el principal ${ID_PRINCIPAL}`);
  if (!(await q('select 1 from anexos where id=$1', [ID_ANEXO])).length) throw new Error(`No existe el anexo ${ID_ANEXO}`);
  if (!(await q('select 1 from tipo_proyecto where id=2 and nombre=$1', ['ARUMA'])).length) throw new Error('El tipo de proyecto 2 no es ARUMA');
  const conUbicacion = (await q(`select 1 from information_schema.columns where table_name='CentroCostos' and column_name='ubicacion'`)).length > 0;
  if ((await q('select 1 from "CentroCostos" where upper(centro_costo)=$1', [NOMBRE_CC])).length) throw new Error(`Ya existe el centro de costos ${NOMBRE_CC}`);
  const ahora = new Date().toISOString();
  const costoDirecto = r2(fases.reduce((a, f) => a + totBase(f), 0));
  const gg = r2((costoDirecto * GG_PCT) / 100);
  const subTotal = r2(costoDirecto + gg);
  const igv = r2(subTotal * 0.18);
  const total = r2(subTotal + igv);

  const [cc] = await q(
    `insert into "CentroCostos" (periodo, cod_cliente, id_centro_costos_principal, centro_costo, estado, presupuesto_estado, presupuesto_costo_directo, presupuesto_gastos_generales, presupuesto_viaticos, presupuesto_monto, id_empresa, id_anexo, id_tipo_proyecto, id_tipo_obra${conUbicacion ? ', ubicacion' : ''})
     values (2026,'TIENDAS ARUMA S.A.C.',$1,$2,'ABIERTO','En_Desarrollo',$3,0,0,$3,$4,$5,2,1${conUbicacion ? ",'Lima'" : ''}) returning id`,
    [ID_PRINCIPAL, NOMBRE_CC, costoDirecto, principal.id_empresa, ID_ANEXO],
  );
  const ID_CC = cc.id;

  const unidades = new Map((await q('select id, simbolo from unidad_medida')).map((u) => [norm(u.simbolo), u.id]));
  if (!unidades.has('DIA')) {
    const [u] = await q(`insert into unidad_medida (codigo, descripcion, estado, simbolo) values ('DIA','Día',true,'dia') returning id`);
    unidades.set('DIA', u.id);
  }
  const productos = new Map();
  for (const r of await q(`select id, descripcion from producto where estado order by id`)) {
    const k = norm(r.descripcion);
    if (!productos.has(k)) productos.set(k, r.id);
  }
  const categorias = await q('select id, descripcion from categoria order by id');
  const prefijo = (s) => (String(s).match(/^\s*(\d+)\s*\./) ?? [])[1] ?? null;
  const catDe = (txt) => {
    const p = txt ? prefijo(txt) : null;
    if (!p) return 10; // sin categoría en el Excel (Obra gruesa): 1. CIVIL
    const l = categorias.filter((c) => prefijo(c.descripcion) === p);
    return l.length ? l[0].id : 10;
  };
  let siguiente = Number((await q(`select max(substring(codigo from 9)::int) m from producto where codigo ~ '^SRV-ARU-[0-9]+$'`))[0].m ?? 0);

  const anio = new Date().getFullYear();
  const maxNum = (await q(`select max(nullif(regexp_replace("IdPresupuesto",'^.*-',''),'')::int) m from "ppto_Principal" where "IdPresupuesto" like $1 and "IdPresupuesto" ~ '-[0-9]+$'`, [`PPTO-${anio}-%`]))[0].m ?? 0;
  const idPpto = `PPTO-${anio}-${String(Number(maxNum) + 1).padStart(3, '0')}`;
  const usuario = 'SISTEMA_CARGA';
  await db.query(
    `insert into "ppto_Principal" ("IdPresupuesto",periodo,"Version","CodigoAnexo","TipoPpto","Proyecto","Concepto","CodCentroCtoPrincipal","CodCentroCto","FechaRequerimiento","FechaEntrega",
       "CostoDirecto","GGPorcentaje","GastosGenerales","UtiliPorcentaje","Utilidad","Viaticos","DsctoComercial","SubTotalSinIGV","IGV","Total","Estado","Usuario","FechaCreacion",
       id_empresa,id_centro_costo,estado_ppto,numero_version)
     values ($1,2026,'V1','TIENDAS ARUMA S.A.C.','Principal',$2,'PPTO CONTRACTUAL',null,'',$3,'',$4,$5,$6,0,0,0,0,$7,$8,$9,'PENDIENTE',$10,$11,$12,$13,'EN_DESARROLLO',1)`,
    [idPpto, NOMBRE_CC, ahora.slice(0, 10), costoDirecto, GG_PCT, gg, subTotal, igv, total, usuario, ahora, principal.id_empresa, ID_CC],
  );
  await db.query(`insert into "ppto_Principal_Historial" ("IdPresupuesto","IdPresupuestoVersion","NumVersion") values ($1,$2,'1')`, [idPpto, `${idPpto}-V1`]).catch(() => null);

  const stamp = Date.now();
  const stats = { fases: 0, partidasNuevasCatalogo: 0, subpartidas: 0, items: 0, prodNuevos: 0, prodReusados: 0 };
  let contFc = 0;
  const nuevos = [];
  for (const [i, fase] of fases.entries()) {
    const idDetalle = `DF-${stamp}-${i}`;
    await db.query(
      `insert into "ppto_DetalleFases" ("IdPresupuesto","IdPresupuestoDetalle","CodCentroCto","IdpptoFase","CostoDirecto","Usuario","FechaCreacion",id_empresa,id_centro_costo) values ($1,$2,'',$3,0,$4,$5,$6,$7)`,
      [idPpto, idDetalle, fase.fase, usuario, ahora, principal.id_empresa, ID_CC],
    );
    stats.fases++;
    const existentes = new Map();
    for (const r of await q('select "IdpptoFaseCategoria" id, "Descripcion" d from "ppto_FasesCategorias" where "IdpptoFase"=$1 order by id', [fase.fase])) if (!existentes.has(norm(r.d))) existentes.set(norm(r.d), r.id);
    let sumaFase = 0;
    for (const [j, sec] of fase.secciones.entries()) {
      let idFc = sec.clave.includes('#') ? null : existentes.get(norm(sec.nombre));
      if (!idFc) {
        idFc = `FC-${String(Date.now() % 1000000).padStart(6, '0')}-${++contFc}`;
        await db.query('insert into "ppto_FasesCategorias" ("IdpptoFaseCategoria","IdpptoFase","Descripcion") values ($1,$2,$3)', [idFc, fase.fase, sec.nombre.toUpperCase()]);
        if (!sec.clave.includes('#')) existentes.set(norm(sec.nombre), idFc);
        stats.partidasNuevasCatalogo++;
      }
      const sumaSec = r2(sec.items.reduce((a, it) => a + r2(it.cantidad * it.pu), 0));
      const sumaSecMeta = r2(sec.items.reduce((a, it) => a + r2(it.cantidad * it.pp), 0));
      const [cat] = await q(
        `insert into "ppto_DetalleFasesCate" ("IdPresupuestoDetalleCategoria","IdPresupuestoDetalle","IdPresupuesto","IdpptoFase","IdpptoFaseCategoria",id_empresa,"CodCentroCto",id_centro_costo,"CostoDirecto","CostoDirectoMeta","Usuario","FechaCreacion")
         values ($1,$2,$3,$4,$5,$6,'',$7,$8,$9,$10,$11) returning id`,
        [`DFC-${stamp}-${i}-${j}`, idDetalle, idPpto, fase.fase, idFc, principal.id_empresa, ID_CC, sumaSec, sumaSecMeta, usuario, ahora],
      );
      stats.subpartidas++;
      sumaFase += sumaSec;
      for (const [k, it] of sec.items.entries()) {
        const idUm = unidades.get(norm(UM[norm(it.um)] ?? it.um));
        if (!idUm) throw new Error(`Unidad sin equivalencia «${it.um}» (fila ${it.fila}, ${fase.hoja})`);
        const clave = norm(it.descripcion);
        let idProd = productos.get(clave);
        if (idProd) stats.prodReusados++;
        else {
          const codigo = `SRV-ARU-${String(++siguiente).padStart(4, '0')}`;
          [{ id: idProd }] = await q(
            `insert into producto (codigo, descripcion, id_categoria, id_unidad_medida, tipo_producto, clase_inventario) values ($1,$2,$3,$4,'SERVICIO','CONSUMIBLE') returning id`,
            [codigo, it.descripcion.toUpperCase(), catDe(it.categoria), idUm],
          );
          productos.set(clave, idProd);
          stats.prodNuevos++;
          nuevos.push({ codigo, cat: catDe(it.categoria), descripcion: it.descripcion.slice(0, 60) });
        }
        await db.query(
          `insert into "ppto_DetalleItems" (id_detalle_categoria,"IdPresupuesto",id_producto,id_unidad_medida,"Item","Cantidad","CostoUnitario","PrecioVenta","CostoTotal","VentaTotal","Orden","CostoUnitarioMeta","CostoTotalMeta")
           values ($1,$2,$3,$4,$5,$6,$7,$7,$8,$8,$9,$10,$11)`,
          [cat.id, idPpto, idProd, idUm, it.item, it.cantidad, r2(it.pu), r2(it.cantidad * it.pu), k, r2(it.pp), r2(it.cantidad * it.pp)],
        );
        stats.items++;
      }
    }
    await db.query('update "ppto_DetalleFases" set "CostoDirecto"=$1 where "IdPresupuestoDetalle"=$2', [r2(sumaFase), idDetalle]);
  }
  await db.query(`update "ppto_DetalleFases" f set "CostoDirectoMeta"=s.t from (select "IdPresupuestoDetalle" d, sum(coalesce("CostoDirectoMeta","CostoDirecto",0)) t from "ppto_DetalleFasesCate" where "IdPresupuesto"=$1 group by 1) s where f."IdPresupuestoDetalle"=s.d and f."IdPresupuesto"=$1`, [idPpto]);
  await db.query(`update "ppto_Principal" p set "CostoDirectoMeta"=s.t from (select sum(coalesce("CostoDirectoMeta","CostoDirecto",0)) t from "ppto_DetalleFases" where "IdPresupuesto"=$1) s where p."IdPresupuesto"=$1`, [idPpto]);

  console.log({ presupuesto: idPpto, centroCosto: `${ID_CC} ${NOMBRE_CC}`, ...stats });
  console.log({ costoDirecto, gastosGenerales12: gg, subTotal, igv, total });
  console.table(await q(`select f."IdpptoFase" fase, count(distinct c.id)::int subpartidas, count(i.id)::int items, sum(i."CostoTotal") base, sum(i."CostoTotalMeta") meta from "ppto_DetalleFases" f join "ppto_DetalleFasesCate" c on c."IdPresupuestoDetalle"=f."IdPresupuestoDetalle" left join "ppto_DetalleItems" i on i.id_detalle_categoria=c.id where f."IdPresupuesto"=$1 group by 1`, [idPpto]));
  const porCat = new Map();
  for (const n of nuevos) porCat.set(n.cat, (porCat.get(n.cat) ?? 0) + 1);
  console.log('Productos nuevos por categoría (id):', Object.fromEntries(porCat));
  await db.query(APLICAR ? 'COMMIT' : 'ROLLBACK');
  console.log(APLICAR ? '\nAPLICADO.' : '\nSIMULACIÓN: se revirtió. Agrega --aplicar.');
} catch (e) {
  await db.query('ROLLBACK').catch(() => {});
  console.error('ERROR:', e.message);
  process.exitCode = 1;
} finally {
  await db.end();
}
