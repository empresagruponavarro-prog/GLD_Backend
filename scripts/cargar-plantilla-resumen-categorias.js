// Crea (o actualiza con --actualizar) la plantilla estándar de «Resumen por categorías» en el Catálogo de Plantillas.
//   node scripts/cargar-plantilla-resumen-categorias.js                       → simulación (revierte todo)
//   node scripts/cargar-plantilla-resumen-categorias.js --aplicar             → guarda TPL-RESUMEN-CAT si no existe
//   node scripts/cargar-plantilla-resumen-categorias.js --actualizar --aplicar → resincroniza las 20 categorías base
import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import pg from 'pg';

const APLICAR = process.argv.includes('--aplicar');
const ACTUALIZAR = process.argv.includes('--actualizar');

const PLANTILLA_ID = 'TPL-RESUMEN-CAT';
const PLANTILLA_NOMBRE = 'RESUMEN POR CATEGORÍAS – OBRA / TIENDA';
const PLANTILLA_DESC =
  'Plantilla estándar de 20 categorías de obra/tienda para carga rápida en Resumen por categorías';
const FASE_RESUMEN_CODIGO = 'RESUMEN-CAT';
const FASE_RESUMEN_NOMBRE = 'RESUMEN POR CATEGORÍAS';

const CATEGORIAS_BASE = [
  { codigo: 'CONS', etiqueta: 'CIVIL' },
  { codigo: 'ENC', etiqueta: 'ENCHAPE' },
  { codigo: 'DRYW', etiqueta: 'DRYWALL/CIELO RASO' },
  { codigo: 'PINT', etiqueta: 'PINTURA' },
  { codigo: 'ESTR', etiqueta: 'CARPINTERIA METALICA 1' },
  { codigo: 'CMLOCAL', etiqueta: 'CARPINTERIA METALICA 2' },
  { codigo: 'ELEC', etiqueta: 'ELECTRICAS Y COMUNICACIONES' },
  { codigo: 'MAVI', etiqueta: 'VIDRIOS Y MAMPARAS' },
  { codigo: 'CPDU', etiqueta: 'CLIMATIZACION' },
  { codigo: 'CAMA', etiqueta: 'MUEBLES DE MELAMINE' },
  { codigo: 'CERRA', etiqueta: 'CERRAMIENTO' },
  { codigo: 'PUERTAS', etiqueta: 'PUERTAS' },
  { codigo: 'EDMT', etiqueta: 'ELIMINACION DE DESMONTE' },
  { codigo: 'GLIMP', etiqueta: 'ORDEN Y LIMPIEZA' },
  { codigo: 'SSOMA', etiqueta: 'PREVENCIONISTA DE RIESGO (PDR)' },
  { codigo: 'IMPACT', etiqueta: 'IMPLEMENTACION DE TIENDA' },
  { codigo: 'TRANS', etiqueta: 'TRANSPORTE' },
  { codigo: 'IMPCAL', etiqueta: 'DOSSIER, DOCUMENTACION' },
  { codigo: 'GUARD', etiqueta: 'GUARDIANIA DE OBRA' },
  { codigo: 'AUCA', etiqueta: 'AUMENTO DE CARGA' },
];

const PREFIJO_NUMERADO = /^\s*\d+(?:\.\d+)*\s*[.\-)]?\s*(?:(?:CD|CI|GG|GV|GF)\b\s*[.\-–:]*\s*)?/i;
function nombreDesdeCategoria(descripcion, codigo = '') {
  const original = String(descripcion ?? '').replace(/\s+/g, ' ').trim();
  const limpio = original.replace(PREFIJO_NUMERADO, '').split('(')[0].replace(/[\s,;:\-–]+$/, '').trim();
  return (limpio || original || String(codigo).trim() || 'SIN CATEGORIA').slice(0, 120).trim();
}

const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();
const q = async (sql, params = []) => (await db.query(sql, params)).rows;

await db.query('BEGIN');
try {
  const existente = await q('SELECT id, "Nombre" FROM "ppto_Plantillas" WHERE "IdPlantilla" = $1', [PLANTILLA_ID]);
  if (existente.length > 0 && !ACTUALIZAR) {
    console.log(`La plantilla ${PLANTILLA_ID} ya existe (${existente[0].Nombre}). Use --actualizar para resincronizar.`);
    await db.query('ROLLBACK');
    process.exit(0);
  }

  const codigos = CATEGORIAS_BASE.map((c) => c.codigo);
  const cats = await q('SELECT id, codigo, descripcion FROM categoria WHERE codigo = ANY($1::text[])', [codigos]);
  const porCodigo = new Map(cats.map((c) => [c.codigo, c]));
  const faltantes = codigos.filter((c) => !porCodigo.has(c));
  if (faltantes.length > 0) {
    throw new Error(`Faltan categorías en la BD: ${faltantes.join(', ')}`);
  }

  const ums = await q(
    `SELECT id, codigo FROM unidad_medida
      WHERE UPPER(codigo) = 'GLB' OR UPPER(descripcion) LIKE 'GLOBAL%'
      ORDER BY (UPPER(codigo) = 'GLB') DESC, id
      LIMIT 1`,
  );
  if (ums.length === 0) throw new Error('No existe la unidad de medida Global (GLB) en unidad_medida.');
  const idGlb = ums[0].id;

  if (existente.length === 0) {
    await db.query(
      'INSERT INTO "ppto_Plantillas" ("IdPlantilla", "Nombre", "Descripcion", "Activo", "FechaCreacion") VALUES ($1, $2, $3, true, now())',
      [PLANTILLA_ID, PLANTILLA_NOMBRE, PLANTILLA_DESC],
    );
  } else {
    await db.query(
      'UPDATE "ppto_Plantillas" SET "Nombre" = $2, "Descripcion" = $3, "Activo" = true WHERE "IdPlantilla" = $1',
      [PLANTILLA_ID, PLANTILLA_NOMBRE, PLANTILLA_DESC],
    );
  }

  await db.query(
    'INSERT INTO "ppto_Fases" ("IdpptoFase", "FaseProyecto") VALUES ($1, $2) ON CONFLICT ("IdpptoFase") DO NOTHING',
    [FASE_RESUMEN_CODIGO, FASE_RESUMEN_NOMBRE],
  );

  // Dejar solo una fase RESUMEN-CAT
  await db.query(
    `DELETE FROM "ppto_Plantillas_Categorias" c
      USING "ppto_Plantillas_Fases" f
      WHERE c."IdPlantillaFase" = f."IdPlantillaFase"
        AND f."IdPlantilla" = $1
        AND f."IdpptoFase" <> $2`,
    [PLANTILLA_ID, FASE_RESUMEN_CODIGO],
  );
  await db.query(
    'DELETE FROM "ppto_Plantillas_Fases" WHERE "IdPlantilla" = $1 AND "IdpptoFase" <> $2',
    [PLANTILLA_ID, FASE_RESUMEN_CODIGO],
  );

  const fasesExist = await q(
    'SELECT id, "IdPlantillaFase" AS codigo FROM "ppto_Plantillas_Fases" WHERE "IdPlantilla" = $1 AND "IdpptoFase" = $2 ORDER BY id',
    [PLANTILLA_ID, FASE_RESUMEN_CODIGO],
  );
  const lote = randomUUID().slice(0, 8);
  let idPlantillaFase;
  if (fasesExist.length > 0) {
    idPlantillaFase = fasesExist[0].codigo;
    if (fasesExist.length > 1) {
      const sobrantes = fasesExist.slice(1).map((f) => f.codigo);
      await db.query('DELETE FROM "ppto_Plantillas_Categorias" WHERE "IdPlantillaFase" = ANY($1::text[])', [sobrantes]);
      await db.query('DELETE FROM "ppto_Plantillas_Fases" WHERE "IdPlantillaFase" = ANY($1::text[])', [sobrantes]);
    }
    await db.query('UPDATE "ppto_Plantillas_Fases" SET "Orden" = 0 WHERE id = $1', [fasesExist[0].id]);
  } else {
    idPlantillaFase = `TPLF-RC-${lote}`;
    await db.query(
      'INSERT INTO "ppto_Plantillas_Fases" ("IdPlantillaFase", "IdPlantilla", "IdpptoFase", "Orden") VALUES ($1, $2, $3, 0)',
      [idPlantillaFase, PLANTILLA_ID, FASE_RESUMEN_CODIGO],
    );
  }

  await db.query('DELETE FROM "ppto_Plantillas_Categorias" WHERE "IdPlantillaFase" = $1', [idPlantillaFase]);

  const resumen = [];
  for (const [idx, base] of CATEGORIAS_BASE.entries()) {
    const cat = porCodigo.get(base.codigo);
    const prodCode = `PPTO-CAT-${cat.id}`;
    const prodDesc = `SERVICIO GLOBAL - ${nombreDesdeCategoria(cat.descripcion, cat.codigo)}`.slice(0, 200);
    await db.query(
      `INSERT INTO producto (codigo, descripcion, id_categoria, id_unidad_medida, tipo_producto, estado)
       VALUES ($1, $2, $3, $4, 'SERVICIO', true)
       ON CONFLICT (codigo) DO NOTHING`,
      [prodCode, prodDesc, cat.id, idGlb],
    );
    const [{ id: prodId }] = await q('SELECT id FROM producto WHERE codigo = $1 LIMIT 1', [prodCode]);

    const catCode = `TPLC-RC-${lote}-${idx}`;
    const itemNum = String(idx + 1).padStart(2, '0');
    await db.query(
      'INSERT INTO "ppto_FasesCategorias" ("IdpptoFaseCategoria", "IdpptoFase", "Descripcion") VALUES ($1, $2, $3)',
      [catCode, FASE_RESUMEN_CODIGO, base.etiqueta],
    );
    const [{ id: idPart }] = await q(
      'INSERT INTO "ppto_Plantillas_Categorias" ("IdPlantillaFase", "IdpptoFaseCategoria", "CostoReferencial", id_categoria) VALUES ($1, $2, 0.00, $3) RETURNING id',
      [idPlantillaFase, catCode, cat.id],
    );
    await db.query(
      `INSERT INTO "ppto_Plantillas_Items" (
        id_plantilla_categoria, id_producto, id_unidad_medida, "Item",
        "Cantidad", "CostoUnitario", "PrecioVenta", "CostoTotal", "VentaTotal",
        "Orden", "Acotacion"
      ) VALUES ($1, $2, $3, $4, 1.00, 0.00, 0.00, 0.00, 0.00, $5, $6)`,
      [idPart, prodId, idGlb, itemNum, idx + 1, base.etiqueta],
    );

    resumen.push({
      orden: idx + 1,
      codigo: cat.codigo,
      id_categoria: cat.id,
      categoria: nombreDesdeCategoria(cat.descripcion, cat.codigo),
      etiqueta: base.etiqueta,
      producto_global: prodCode,
    });
  }

  await db.query(
    `DELETE FROM "ppto_FasesCategorias" fc
      WHERE fc."IdpptoFase" = $1
        AND fc."IdpptoFaseCategoria" LIKE 'TPLC-RC-%'
        AND NOT EXISTS (SELECT 1 FROM "ppto_Plantillas_Categorias" pc WHERE pc."IdpptoFaseCategoria" = fc."IdpptoFaseCategoria")
        AND NOT EXISTS (SELECT 1 FROM "ppto_DetalleFasesCate" dfc WHERE dfc."IdpptoFaseCategoria" = fc."IdpptoFaseCategoria")`,
    [FASE_RESUMEN_CODIGO],
  );

  console.table(resumen);
  if (APLICAR) {
    await db.query('COMMIT');
    console.log(`\nAPLICADO: plantilla ${PLANTILLA_ID} (${PLANTILLA_NOMBRE}) guardada con ${resumen.length} categorías.`);
  } else {
    await db.query('ROLLBACK');
    console.log('\nSIMULACIÓN: no se guardó nada. Agregue --aplicar para guardar.');
  }
} catch (e) {
  await db.query('ROLLBACK').catch(() => {});
  console.error('ERROR:', e.message);
  process.exitCode = 1;
} finally {
  await db.end();
}
