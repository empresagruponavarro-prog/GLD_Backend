// Rearma los paquetes de un presupuesto APROBADO con los de la hoja de resumen del proveedor (una partida → un paquete).
// Usa tambo-mariategui-sjl-paquetes.datos.json (extraer-paquetes-hoja-sjl.js) y cruza cada partida con el Meta cargado.
// Los ítems que la hoja no menciona toman el paquete de su categoría del catálogo (se listan). No crea paquetes vacíos.
// Se detiene si algún paquete actual tiene cotizaciones, o si algo más depende de él (llave foránea).
//   --dividir   → lo que la hoja reparte en dos paquetes se separa en dos ítems (el ítem queda con su parte y la otra va a un ítem nuevo, Base 0, Meta = precio
//                 de esa línea) y las partidas de la hoja con cantidad que no tienen ítem se agregan en «COMPRA DE ACTIVOS (LUMINARIAS, MOTORES)» de OBRA GRUESA.
//                 El total Meta no cambia por lo dividido; sube solo por lo que se agrega. Repetirlo no duplica (los ítems nuevos se reconocen por su descripción).
//   --ajustar-meta → además fija el Meta de cada ítem con lo que dice la hoja (suma de cantidad × P.U. de sus partidas); sirve cuando el Meta guardado es
//                    viejo y no se puede recargar (presupuesto ya aprobado). No toca el Base. Los ítems que la hoja no menciona conservan su Meta.
//   --solo-hoja    → los ítems que la hoja no menciona quedan «Sin paquete» (no se reparten por su categoría).
//   node scripts/armar-paquetes-desde-hoja.js PPTO-2026-411 [--solo-hoja] [--dividir] [--ajustar-meta] [--fase-og=33eaafb0] [--meta=tambo-mariategui-sjl-meta.datos.json] [--reglas=tambo-mariategui-sjl-meta.reglas.json] [--aplicar]
import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
const aqui = path.dirname(fileURLToPath(import.meta.url));
const APLICAR = process.argv.includes('--aplicar');
const ID_PPTO = process.argv.slice(2).find((a) => !a.startsWith('--'));
if (!ID_PPTO) throw new Error('Uso: node scripts/armar-paquetes-desde-hoja.js <IdPresupuesto> [--aplicar]');
const arg = (n, d) => (process.argv.find((a) => a.startsWith(`--${n}=`))?.slice(n.length + 3)) ?? d;
const leer = (f) => JSON.parse(fs.readFileSync(path.resolve(aqui, f), 'utf-8'));
const hoja = leer('tambo-mariategui-sjl-paquetes.datos.json');
const metas = leer(arg('meta', 'tambo-mariategui-sjl-meta.datos.json'));
const reglas = fs.existsSync(path.resolve(aqui, arg('reglas', 'tambo-mariategui-sjl-meta.reglas.json'))) ? leer(arg('reglas', 'tambo-mariategui-sjl-meta.reglas.json')) : [];
const norm = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Za-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim().toUpperCase();
const bi = (s) => { const m = new Map(); const t = norm(s); for (let i = 0; i < t.length - 1; i++) { const g = t.slice(i, i + 2); m.set(g, (m.get(g) ?? 0) + 1); } return m; };
const dice = (a, b) => { const A = bi(a), B = bi(b); let inter = 0, ta = 0, tb = 0; for (const [g, n] of A) { ta += n; inter += Math.min(n, B.get(g) ?? 0); } for (const n of B.values()) tb += n; return ta + tb ? (2 * inter) / (ta + tb) : 0; };
const prefijo = (s) => (String(s).match(/^\s*(\d+)\s*\./) ?? [])[1] ?? null;
const DETALLE = arg('detalle', null);
const DIVIDIR = process.argv.includes('--dividir');
const SOLO_HOJA = process.argv.includes('--solo-hoja');
const AJUSTAR = process.argv.includes('--ajustar-meta');
const FASE_OG = arg('fase-og', '33eaafb0');
const r2 = (n) => Math.round(n * 100) / 100;
const NOMBRE = (h) => h.replace('CARPITERIA', 'CARPINTERIA');
// Paquete por defecto de un ítem que la hoja no menciona: por el número de su categoría del catálogo.
const POR_CATEGORIA = { 1: 'CIVIL', 2: 'CIVIL', 3: 'ENCHAPE', 4: 'DRYWALL', 5: 'PINTURA', 6: 'CARPINTERIA METALICA 1', 7: 'ELECTRICOS', 8: 'VIDRIOS Y CELOSIAS', 9: 'CLIMATIZACION', 10: 'MUEBLES DE MELAMINA', 11: 'CERRAMIENTO', 14: 'ORDEN Y LIMPIEZA', 15: 'GUARDIANIA', 16: 'PUERTAS', 17: 'SOMMA', 21: 'IMPLEMENTACION', 25: 'TRANSPORTE LIMA', 27: 'DOCUMENTACION', 29: 'GUARDIANIA', 33: 'AUMENTO DE CARGA' };

const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();
const q = async (s, p = []) => (await db.query(s, p)).rows;
await db.query('BEGIN');
try {
  const [pp] = await q(`select id, estado_ppto from "ppto_Principal" where "IdPresupuesto"=$1`, [ID_PPTO]);
  if (!pp) throw new Error(`No existe ${ID_PPTO}`);
  const items = await q(
    `select i.id, i."Item" item, i."Cantidad"::float cantidad, i."CostoTotalMeta"::float meta, i."CostoTotal"::float base, i.id_paquete, p.descripcion, c.descripcion cat, f."IdpptoFase" fase
       from "ppto_DetalleItems" i join producto p on p.id=i.id_producto left join categoria c on c.id=p.id_categoria
       join "ppto_DetalleFasesCate" fc on fc.id=i.id_detalle_categoria join "ppto_DetalleFases" f on f."IdPresupuestoDetalle"=fc."IdPresupuestoDetalle"
      where i."IdPresupuesto"=$1`, [ID_PPTO]);
  const viejos = await q(`select pq.id, pq.codigo, pq.modalidad, (select count(*)::int from ppto_cotizacion c where c.id_paquete=pq.id) cot from ppto_paquete pq where pq.id_presupuesto=$1`, [pp.id]);
  if (viejos.some((v) => v.cot > 0)) throw new Error('Hay paquetes con cotizaciones: no se tocan. Revierta la adjudicación primero.');

  // 1) cada partida de la hoja → su línea del META (misma descripción y precio)
  const libres = metas.map((m) => ({ m, usada: false }));
  const metaDePaquete = new Map(); // línea META → paquete
  let sinLineaMeta = 0;
  for (const l of hoja.lineas) {
    const cand = libres.filter((x) => !x.usada && norm(x.m.desc) === norm(l.desc) && Math.abs(x.m.pu - l.pu) < 0.01);
    const x = cand.find((c) => Math.abs(c.m.cantidad - l.cantidad) < 0.0001) ?? cand[0];
    if (!x) { sinLineaMeta++; continue; }
    x.usada = true; metaDePaquete.set(x.m, { nombre: NOMBRE(l.paquete), h: l });
  }
  // 2) línea del META → ítem (misma lógica que cargar-meta-ppto.js)
  const porDesc = new Map();
  for (const it of items) (porDesc.get(norm(it.descripcion)) ?? porDesc.set(norm(it.descripcion), []).get(norm(it.descripcion))).push(it);
  const huerfanas = []; // líneas de la hoja con cantidad y sin ítem
  const partidos = new Map(); // ítems cuyas líneas de la hoja caen en paquetes distintos
  const paqueteDeItem = new Map(); // id ítem → { nombre, monto } (gana el de mayor monto)
  for (const [m, v] of metaDePaquete) {
    const nombre = v.nombre;
    let it = null;
    const regla = reglas.find((r) => r.hoja === m.hoja && r.item === m.item && norm(m.desc).startsWith(norm(r.descInicia)));
    if (regla) it = items.find((x) => x.item === regla.destino.item && x.fase === regla.destino.fase && norm(x.descripcion).includes(norm(regla.destino.descContiene))) ?? null;
    if (!it) { const cand = porDesc.get(norm(m.desc)) ?? []; it = cand.length === 1 ? cand[0] : (cand.find((c) => c.item === m.item) ?? cand[0] ?? null); }
    if (!it) { let best = null, bs = 0; for (const c of items) { let s = dice(c.descripcion, m.desc); if (c.item === m.item) s += 0.08; if (s > bs) { bs = s; best = c; } } if (best && bs >= 0.86) it = best; }
    if (DETALLE && nombre === DETALLE) console.log('  línea', m.hoja.slice(0, 4), m.item, m.desc.slice(0, 45), '|', m.cantidad, 'x', m.pu.toFixed(2), '→', it ? `ítem ${it.item} meta ${it.meta}` : 'SIN ÍTEM');
    if (!it) { if (m.cantidad > 0) huerfanas.push({ m: { ...m, cantidad: v.h.cantidad, pu: v.h.pu }, nombre }); continue; }
    const monto = v.h.cantidad * v.h.pu;
    const pt = partidos.get(it.id) ?? partidos.set(it.id, { it, por: new Map(), lineas: [] }).get(it.id); pt.por.set(nombre, (pt.por.get(nombre) ?? 0) + monto); pt.lineas.push({ m, nombre, h: v.h });
    const a = paqueteDeItem.get(it.id);
    if (!a || monto > a.monto) paqueteDeItem.set(it.id, { nombre, monto });
  }
  // 2b) --dividir: separar lo que la hoja reparte y agregar lo que falta
  const nuevosItems = []; // { it (como los demás), nombre }
  if (DIVIDIR) {
    const ppto = (await q('select * from "ppto_Principal" where "IdPresupuesto"=$1', [ID_PPTO]))[0];
    const unidades = new Map((await q('select id, simbolo from unidad_medida')).map((u) => [norm(u.simbolo), u.id]));
    const UM = { UND: 'und', UNID: 'und', UN: 'und', GLB: 'glb', ML: 'ml', M2: 'm2', M3: 'm3', MES: 'mes', PTO: 'pto', KG: 'KG' };
    const productos = new Map();
    for (const r of await q(`select id, descripcion from producto order by (codigo like 'SRV-TMB-%') desc, id`)) { const k = norm(r.descripcion); if (!productos.has(k)) productos.set(k, r.id); }
    let siguiente = Number((await q(`select max(substring(codigo from 9)::int) m from producto where codigo ~ '^SRV-TMB-[0-9]+$'`))[0].m ?? 1000);
    const categorias0 = await q('select id, descripcion from categoria');
    const catDe = (txt) => { const pf = prefijo(txt); if (!pf || pf === '1') return 10; if (pf === '6') return 66; const l = categorias0.filter((c) => prefijo(c.descripcion) === pf); return l.length === 1 ? l[0].id : 10; };
    const existentes = new Map(); // descripción → ítem ya creado antes por este script (SRV-TMB nuevos con Base 0)
    for (const it of items) if (!(it.base > 0)) existentes.set(norm(it.descripcion), it);
    const crear = async (idCat, m, nombre, cantidad) => {
      const idUm = unidades.get(norm(UM[norm(m.um)] ?? m.um)) ?? unidades.get('UND');
      let idProd = productos.get(norm(m.desc));
      if (!idProd) [{ id: idProd }] = await q(`insert into producto (codigo, descripcion, id_categoria, id_unidad_medida, tipo_producto, clase_inventario) values ($1,$2,$3,$4,'SERVICIO','CONSUMIBLE') returning id`, [`SRV-TMB-${++siguiente}`, m.desc.toUpperCase(), catDe(m.categoria), idUm]);
      productos.set(norm(m.desc), idProd);
      const unit = r2(m.pu), total = r2(r2(cantidad) * unit);
      const ord = Number((await q('select coalesce(max("Orden"),-1)+1 n from "ppto_DetalleItems" where id_detalle_categoria=$1', [idCat]))[0].n);
      const [{ id }] = await q(
        `insert into "ppto_DetalleItems" (id_detalle_categoria,"IdPresupuesto",id_producto,id_unidad_medida,"Item","Cantidad","CostoUnitario","PrecioVenta","CostoTotal","VentaTotal","Orden","CostoUnitarioMeta","CostoTotalMeta")
         values ($1,$2,$3,$4,$5,$6,0,0,0,0,$7,$8,$9) returning id`, [idCat, ID_PPTO, idProd, idUm, m.item, cantidad, ord, unit, total]);
      nuevosItems.push({ it: { id, item: m.item, cantidad, meta: total, descripcion: m.desc, cat: m.categoria, id_paquete: null }, nombre });
    };
    // a) ítems partidos: el ítem se queda con la línea que más se le parece
    let partidosN = 0;
    for (const pt of partidos.values()) {
      if (pt.por.size < 2) continue;
      const orden = [...pt.lineas].sort((a, b) => dice(pt.it.descripcion, b.m.desc) - dice(pt.it.descripcion, a.m.desc));
      const principal = orden[0].nombre;
      const propias = pt.lineas.filter((l) => l.nombre === principal);
      const otras = pt.lineas.filter((l) => l.nombre !== principal);
      const totalP = r2(propias.reduce((a, l) => a + l.h.cantidad * l.h.pu, 0));
      await db.query('update "ppto_DetalleItems" set "CostoUnitarioMeta"=$1, "CostoTotalMeta"=$2 where id=$3', [Math.round((totalP / pt.it.cantidad) * 10000) / 10000, totalP, pt.it.id]);
      pt.it.meta = totalP;
      pt.lineas = propias; // el ajuste de más abajo solo cuenta lo que se queda en este ítem
      paqueteDeItem.set(pt.it.id, { nombre: principal, monto: 0 });
      const [{ idc }] = await q('select id_detalle_categoria idc from "ppto_DetalleItems" where id=$1', [pt.it.id]);
      for (const o of otras) if (!existentes.has(norm(o.m.desc))) { await crear(idc, { ...o.m, pu: o.h.pu }, o.nombre, o.h.cantidad); partidosN++; }
    }
    // b) partidas de la hoja con cantidad y sin ítem
    let idCatAC = null;
    for (const h of huerfanas) {
      if (existentes.has(norm(h.m.desc))) continue;
      if (!idCatAC) {
        const [fase] = await q('select "IdPresupuestoDetalle" d from "ppto_DetalleFases" where "IdPresupuesto"=$1 and "IdpptoFase"=$2 order by id limit 1', [ID_PPTO, FASE_OG]);
        if (!fase) throw new Error(`El presupuesto no tiene la fase ${FASE_OG}`);
        const NOMBRE_FC = 'COMPRA DE ACTIVOS (LUMINARIAS, MOTORES)';
        let [fc] = await q('select "IdpptoFaseCategoria" id from "ppto_FasesCategorias" where "IdpptoFase"=$1 and upper("Descripcion")=$2 order by id limit 1', [FASE_OG, NOMBRE_FC]);
        if (!fc) { fc = { id: `FC-${String(Date.now() % 1000000).padStart(6, '0')}-ac` }; await db.query('insert into "ppto_FasesCategorias" ("IdpptoFaseCategoria","IdpptoFase","Descripcion") values ($1,$2,$3)', [fc.id, FASE_OG, NOMBRE_FC]); }
        let [cat] = await q('select id from "ppto_DetalleFasesCate" where "IdPresupuestoDetalle"=$1 and "IdpptoFaseCategoria"=$2', [fase.d, fc.id]);
        if (!cat) [cat] = await q(`insert into "ppto_DetalleFasesCate" ("IdPresupuestoDetalle","IdPresupuesto","IdpptoFase","IdpptoFaseCategoria",id_empresa,"CodCentroCto",id_centro_costo,"CostoDirecto","Usuario","FechaCreacion") values ($1,$2,$3,$4,$5,'',$6,0,'SISTEMA_CARGA',now()) returning id`, [fase.d, ID_PPTO, FASE_OG, fc.id, ppto.id_empresa, ppto.id_centro_costo]);
        idCatAC = cat.id;
      }
      await crear(idCatAC, h.m, h.nombre, h.m.cantidad);
    }
    console.log({ itemsNuevosPorDividir: partidosN, lineasSinItem: huerfanas.length, itemsCreados: nuevosItems.length }); console.table(nuevosItems.map((n) => ({ item: n.it.item, descripcion: n.it.descripcion.slice(0, 50), paquete: n.nombre, meta: n.it.meta })));
    await db.query(`update "ppto_DetalleFasesCate" c set "CostoDirectoMeta"=s.t from (select id_detalle_categoria id, sum("CostoTotalMeta") t from "ppto_DetalleItems" where "IdPresupuesto"=$1 group by 1) s where c.id=s.id and c."IdPresupuesto"=$1`, [ID_PPTO]);
    await db.query(`update "ppto_DetalleFases" f set "CostoDirectoMeta"=s.t from (select "IdPresupuestoDetalle" d, sum(coalesce("CostoDirectoMeta","CostoDirecto",0)) t from "ppto_DetalleFasesCate" where "IdPresupuesto"=$1 group by 1) s where f."IdPresupuestoDetalle"=s.d and f."IdPresupuesto"=$1`, [ID_PPTO]);
    await db.query(`update "ppto_Principal" p set "CostoDirectoMeta"=s.t from (select sum(coalesce("CostoDirectoMeta","CostoDirecto",0)) t from "ppto_DetalleFases" where "IdPresupuesto"=$1) s where p."IdPresupuesto"=$1`, [ID_PPTO]);
  }
  if (AJUSTAR) {
    let ajustados = 0;
    for (const pt of partidos.values()) {
      const it = pt.it;
      if (!(it.cantidad > 0)) continue;
      const total = r2(pt.lineas.reduce((a, l) => a + l.h.cantidad * l.h.pu, 0));
      if (total < 0.01 || Math.abs(total - it.meta) < 0.005) continue;
      await db.query('update "ppto_DetalleItems" set "CostoUnitarioMeta"=$1, "CostoTotalMeta"=$2 where id=$3', [Math.round((total / it.cantidad) * 10000) / 10000, total, it.id]);
      it.meta = total; ajustados++;
    }
    await db.query(`update "ppto_DetalleFasesCate" c set "CostoDirectoMeta"=s.t from (select id_detalle_categoria id, sum("CostoTotalMeta") t from "ppto_DetalleItems" where "IdPresupuesto"=$1 group by 1) s where c.id=s.id and c."IdPresupuesto"=$1`, [ID_PPTO]);
    await db.query(`update "ppto_DetalleFases" f set "CostoDirectoMeta"=s.t from (select "IdPresupuestoDetalle" d, sum(coalesce("CostoDirectoMeta","CostoDirecto",0)) t from "ppto_DetalleFasesCate" where "IdPresupuesto"=$1 group by 1) s where f."IdPresupuestoDetalle"=s.d and f."IdPresupuesto"=$1`, [ID_PPTO]);
    await db.query(`update "ppto_Principal" p set "CostoDirectoMeta"=s.t from (select sum(coalesce("CostoDirectoMeta","CostoDirecto",0)) t from "ppto_DetalleFases" where "IdPresupuesto"=$1) s where p."IdPresupuesto"=$1`, [ID_PPTO]);
    console.log({ itemsConMetaAjustado: ajustados });
  }
  // 3) el resto, por su categoría
  const aPor = new Map(); const porDefecto = []; const sinPaquete = [];
  for (const it of items) {
    let nombre = paqueteDeItem.get(it.id)?.nombre;
    if (!nombre) {
      if (!(it.cantidad > 0)) continue; // sin cantidad: no pide compra, la aprobación lo limpia
      nombre = SOLO_HOJA ? null : (POR_CATEGORIA[prefijo(it.cat)] ?? null);
      if (!nombre) { sinPaquete.push({ item: it.item, descripcion: it.descripcion.slice(0, 50), cat: (it.cat ?? '').slice(0, 30) }); continue; }
      porDefecto.push({ item: it.item, descripcion: it.descripcion.slice(0, 50), cat: (it.cat ?? '').slice(0, 30), paquete: nombre });
    }
    (aPor.get(nombre) ?? aPor.set(nombre, []).get(nombre)).push(it);
  }

  for (const n of nuevosItems) (aPor.get(n.nombre) ?? aPor.set(n.nombre, []).get(n.nombre)).push(n.it);
  // 4) reemplazar paquetes
  const modalidadDe = (its) => { const c = new Map(); for (const it of its) if (it.id_paquete) c.set(it.id_paquete, (c.get(it.id_paquete) ?? 0) + 1); const top = [...c].sort((a, b) => b[1] - a[1])[0]?.[0]; return viejos.find((v) => v.id === top)?.modalidad ?? 'COTIZA'; };
  const categorias = await q('select id, descripcion from categoria');
  await db.query('update "ppto_DetalleItems" set id_paquete=null where "IdPresupuesto"=$1', [ID_PPTO]);
  await db.query('delete from ppto_paquete where id_presupuesto=$1', [pp.id]);
  let n = 0; const resumen = [];
  for (const nombre of [...hoja.orden.map(NOMBRE), ...[...aPor.keys()].filter((k) => !hoja.orden.map(NOMBRE).includes(k))]) {
    const its = aPor.get(nombre); if (!its?.length) continue;
    n++;
    const catId = categorias.find((c) => prefijo(c.descripcion) === prefijo(its[0].cat))?.id ?? null;
    const [{ id }] = await q(
      `insert into ppto_paquete (id_presupuesto, codigo, nombre, id_categoria, modalidad, orden, creado_por) values ($1,$2,$3,$4,$5,$6,'SCRIPT-HOJA') returning id`,
      [pp.id, `PQ-${String(n).padStart(2, '0')}`, nombre, catId, modalidadDe(its), n]);
    await db.query('update "ppto_DetalleItems" set id_paquete=$1 where id = any($2::int[])', [id, its.map((i) => i.id)]);
    const enHoja = hoja.lineas.filter((l) => NOMBRE(l.paquete) === nombre).reduce((a, l) => a + l.cantidad * l.pu, 0); const meta = its.reduce((a, i) => a + i.meta, 0); resumen.push({ paquete: `PQ-${String(n).padStart(2, '0')} ${nombre}`, items: its.length, meta: meta.toFixed(2), hoja: enHoja.toFixed(2), dif: (meta - enHoja).toFixed(2) });
  }
  console.log({ presupuesto: ID_PPTO, estado: pp.estado_ppto, paquetesAnteriores: viejos.length, partidasHoja: hoja.lineas.length, partidasSinLineaMeta: sinLineaMeta, itemsPorCategoria: porDefecto.length, itemsSinPaquete: sinPaquete.length });
  console.table(resumen);
  if (porDefecto.length) { console.log('Ítems que la hoja no menciona (van por su categoría):'); console.table(porDefecto.slice(0, 40)); }
  const dividos = [...partidos.values()].filter((x) => x.por.size > 1).map((x) => ({ item: x.it.item, descripcion: x.it.descripcion.slice(0, 40), reparto: [...x.por].map(([k, v]) => `${k} ${v.toFixed(0)}`).join(' / '), queda_en: paqueteDeItem.get(x.it.id).nombre }));
  if (dividos.length) { console.log('Ítems cuyas líneas la hoja reparte en varios paquetes (en el sistema un ítem va a un solo paquete):'); console.table(dividos); }
  if (sinPaquete.length) { console.log('Ítems con cantidad que quedan «Sin paquete»:'); console.table(sinPaquete.slice(0, 40)); }
  await db.query(APLICAR ? 'COMMIT' : 'ROLLBACK');
  console.log(APLICAR ? '\nAPLICADO.' : '\nSIMULACIÓN: se revirtió. Agrega --aplicar.');
} catch (e) { await db.query('ROLLBACK').catch(() => {}); console.error('ERROR:', e.message); process.exitCode = 1; } finally { await db.end(); }
