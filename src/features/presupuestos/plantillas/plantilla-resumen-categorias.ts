import { BadRequestException, ConflictException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { AlmacenSql, I, T, TN, sqlTag, type Tx } from '../../almacen/shared/almacen-sql.js';
import { nombreDesdeCategoria } from '../procura/shared/paquetes.js';
import {
  FASE_RESUMEN_CODIGO,
  FASE_RESUMEN_NOMBRE,
  codigoProductoGlobal,
} from '../resumen-categorias/resumen-categorias.js';
import { redondear2 } from '../shared/costos-meta.js';

export const PLANTILLA_RESUMEN_BASE_ID = 'TPL-RESUMEN-CAT';
export const PLANTILLA_RESUMEN_BASE_NOMBRE = 'RESUMEN POR CATEGORÍAS – OBRA / TIENDA';
export const PLANTILLA_RESUMEN_BASE_DESC =
  'Plantilla estándar de 20 categorías de obra/tienda para carga rápida en Resumen por categorías';

export interface CategoriaBaseResumen {
  readonly codigo: string;
  readonly etiqueta: string;
}

export const CATEGORIAS_BASE_RESUMEN: readonly CategoriaBaseResumen[] = [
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

export interface FilaResumenPlantillaInput {
  id_categoria: number;
  etiqueta: string;
  monto_sin_igv?: number;
}

interface CategoriaRow {
  id: number;
  codigo: string;
  descripcion: string | null;
}

const f2 = (n: number): string => redondear2(n).toFixed(2);

/** Una plantilla es de tipo «Resumen por categorías» si tiene exactamente una fase y es `RESUMEN-CAT`. */
export function esPlantillaResumenCategorias(
  fases: readonly { IdpptoFase: string | null | undefined }[],
): boolean {
  return fases.length === 1 && fases[0]?.IdpptoFase === FASE_RESUMEN_CODIGO;
}

/**
 * Asegura la fase maestra `RESUMEN-CAT`, elimina cualquier otra fase de la plantilla
 * y garantiza una única fila `ppto_Plantillas_Fases` para `RESUMEN-CAT` devolviendo su `IdPlantillaFase`.
 */
export async function asegurarFasePlantillaResumen(
  sql: AlmacenSql,
  tx: Tx,
  idPlantilla: string,
): Promise<string> {
  const q = sqlTag(sql);
  await q.run(tx)`
    INSERT INTO "ppto_Fases" ("IdpptoFase", "FaseProyecto")
    VALUES (${FASE_RESUMEN_CODIGO}::text, ${FASE_RESUMEN_NOMBRE}::text)
    ON CONFLICT ("IdpptoFase") DO NOTHING`;

  await q.run(tx)`
    DELETE FROM "ppto_Plantillas_Categorias" c
     USING "ppto_Plantillas_Fases" f
     WHERE c."IdPlantillaFase" = f."IdPlantillaFase"
       AND f."IdPlantilla" = ${idPlantilla}::text
       AND f."IdpptoFase" <> ${FASE_RESUMEN_CODIGO}::text`;
  await q.run(tx)`
    DELETE FROM "ppto_Plantillas_Fases"
     WHERE "IdPlantilla" = ${idPlantilla}::text
       AND "IdpptoFase" <> ${FASE_RESUMEN_CODIGO}::text`;

  const existentes = await q.rows<{ id: number; codigo: string }>({ id: I, codigo: T }, tx)`
    SELECT id, "IdPlantillaFase"::text AS codigo
      FROM "ppto_Plantillas_Fases"
     WHERE "IdPlantilla" = ${idPlantilla}::text
       AND "IdpptoFase" = ${FASE_RESUMEN_CODIGO}::text
     ORDER BY id`;

  if (existentes.length > 0) {
    const primera = existentes[0];
    if (existentes.length > 1) {
      const sobrantes = existentes.slice(1).map((e) => e.codigo).join(',');
      await q.run(tx)`
        DELETE FROM "ppto_Plantillas_Categorias"
         WHERE "IdPlantillaFase" = ANY(string_to_array(${sobrantes}::text, ','))`;
      await q.run(tx)`
        DELETE FROM "ppto_Plantillas_Fases"
         WHERE "IdPlantillaFase" = ANY(string_to_array(${sobrantes}::text, ','))`;
    }
    await q.run(tx)`
      UPDATE "ppto_Plantillas_Fases" SET "Orden" = 0 WHERE id = ${primera.id}::int`;
    return primera.codigo;
  }

  const lote = randomUUID().slice(0, 8);
  const codigo = `TPLF-RC-${lote}`;
  await q.run(tx)`
    INSERT INTO "ppto_Plantillas_Fases" ("IdPlantillaFase", "IdPlantilla", "IdpptoFase", "Orden")
    VALUES (${codigo}::text, ${idPlantilla}::text, ${FASE_RESUMEN_CODIGO}::text, 0)`;
  return codigo;
}

/**
 * Reemplaza las filas de una plantilla de tipo «Resumen por categorías» en el orden exacto recibido.
 * Cada fila crea un registro dedicado `TPLC-RC-...` en `ppto_FasesCategorias`, su `ppto_Plantillas_Categorias`
 * y un ítem global `1 GLB` (`PPTO-CAT-<id_categoria>`) en `ppto_Plantillas_Items`.
 */
export async function sincronizarFilasPlantillaResumen(
  sql: AlmacenSql,
  tx: Tx,
  idPlantilla: string,
  filas: readonly FilaResumenPlantillaInput[],
): Promise<void> {
  const q = sqlTag(sql);

  const filasNorm = filas.map((f) => {
    const etiqueta = f.etiqueta.trim().replace(/\s+/g, ' ').toUpperCase();
    if (!etiqueta) throw new BadRequestException('Cada fila debe tener una etiqueta o nombre');
    const monto = redondear2(Number(f.monto_sin_igv ?? 0));
    if (!Number.isFinite(monto) || monto < 0) {
      throw new BadRequestException(`El monto referencial de «${etiqueta}» debe ser mayor o igual a cero`);
    }
    return {
      id_categoria: f.id_categoria,
      etiqueta,
      monto,
    };
  });

  const idsCategoria = [...new Set(filasNorm.map((f) => f.id_categoria))];
  const mapaCategorias = await validarCategorias(sql, tx, idsCategoria);
  const idPlantillaFase = await asegurarFasePlantillaResumen(sql, tx, idPlantilla);

  // Recrear en orden garantiza que `ORDER BY c.id ASC` en `getCompleta` conserve el orden exacto.
  await q.run(tx)`
    DELETE FROM "ppto_Plantillas_Categorias"
     WHERE "IdPlantillaFase" = ${idPlantillaFase}::text`;

  if (filasNorm.length > 0) {
    const idGlb = await obtenerUnidadGlobal(sql, tx);
    const productosPorCat = await asegurarProductosGlobales(sql, tx, mapaCategorias, idGlb);
    const lote = randomUUID().slice(0, 8);

    for (const [idx, fila] of filasNorm.entries()) {
      const prodId = productosPorCat.get(fila.id_categoria);
      if (!prodId) {
        throw new BadRequestException(`No se pudo resolver el producto global para la categoría ${fila.id_categoria}`);
      }
      const catCode = `TPLC-RC-${lote}-${idx}`;
      const montoTxt = f2(fila.monto);
      const itemNum = String(idx + 1).padStart(2, '0');

      await q.run(tx)`
        INSERT INTO "ppto_FasesCategorias" ("IdpptoFaseCategoria", "IdpptoFase", "Descripcion")
        VALUES (${catCode}::text, ${FASE_RESUMEN_CODIGO}::text, ${fila.etiqueta}::text)`;

      const [part] = await q.rows<{ id: number }>({ id: I }, tx)`
        INSERT INTO "ppto_Plantillas_Categorias" (
          "IdPlantillaFase", "IdpptoFaseCategoria", "CostoReferencial", id_categoria
        ) VALUES (
          ${idPlantillaFase}::text, ${catCode}::text, ${montoTxt}::numeric, ${fila.id_categoria}::int
        ) RETURNING id`;

      await q.run(tx)`
        INSERT INTO "ppto_Plantillas_Items" (
          id_plantilla_categoria, id_producto, id_unidad_medida, "Item",
          "Cantidad", "CostoUnitario", "PrecioVenta", "CostoTotal", "VentaTotal",
          "Orden", "Acotacion"
        ) VALUES (
          ${part.id}::int, ${prodId}::int, ${idGlb}::int, ${itemNum}::text,
          1.00, ${montoTxt}::numeric, 0.00, ${montoTxt}::numeric, 0.00,
          ${idx + 1}::int, ${fila.etiqueta}::text
        )`;
    }
  }

  await q.run(tx)`
    DELETE FROM "ppto_FasesCategorias" fc
     WHERE fc."IdpptoFase" = ${FASE_RESUMEN_CODIGO}::text
       AND fc."IdpptoFaseCategoria" LIKE 'TPLC-RC-%'
       AND NOT EXISTS (
         SELECT 1 FROM "ppto_Plantillas_Categorias" pc WHERE pc."IdpptoFaseCategoria" = fc."IdpptoFaseCategoria"
       )
       AND NOT EXISTS (
         SELECT 1 FROM "ppto_DetalleFasesCate" dfc WHERE dfc."IdpptoFaseCategoria" = fc."IdpptoFaseCategoria"
       )`;
}

/** Resuelve las 20 categorías base habituales de obra/tienda presentes en la tabla `categoria`. */
export async function resolverFilasBaseResumen(
  sql: AlmacenSql,
  tx: Tx,
): Promise<FilaResumenPlantillaInput[]> {
  const codigosCsv = CATEGORIAS_BASE_RESUMEN.map((c) => c.codigo).join(',');
  const encontradas = await sqlTag(sql).rows<{ id: number; codigo: string }>({ id: I, codigo: T }, tx)`
    SELECT id, codigo::text AS codigo
      FROM categoria
     WHERE codigo = ANY(string_to_array(${codigosCsv}::text, ','))`;
  const porCodigo = new Map(encontradas.map((c) => [c.codigo, c.id]));

  const filas: FilaResumenPlantillaInput[] = [];
  for (const base of CATEGORIAS_BASE_RESUMEN) {
    const id = porCodigo.get(base.codigo);
    if (id !== undefined) {
      filas.push({ id_categoria: id, etiqueta: base.etiqueta, monto_sin_igv: 0 });
    }
  }
  return filas;
}

async function validarCategorias(
  sql: AlmacenSql,
  tx: Tx,
  ids: readonly number[],
): Promise<Map<number, CategoriaRow>> {
  if (ids.length === 0) return new Map();
  const csv = ids.join(',');
  const encontradas = await sqlTag(sql).rows<CategoriaRow>({ id: I, codigo: T, descripcion: TN }, tx)`
    SELECT id, codigo::text AS codigo, descripcion::text AS descripcion
      FROM categoria
     WHERE id = ANY(string_to_array(${csv}::text, ',')::int[])`;
  const mapa = new Map(encontradas.map((c) => [c.id, c]));
  const faltan = ids.filter((id) => !mapa.has(id));
  if (faltan.length > 0) {
    throw new BadRequestException(`Categoría(s) no encontrada(s): ${faltan.join(', ')}`);
  }
  return mapa;
}

async function obtenerUnidadGlobal(sql: AlmacenSql, tx: Tx): Promise<number> {
  const [um] = await sqlTag(sql).rows<{ id: number }>({ id: I }, tx)`
    SELECT id
      FROM unidad_medida
     WHERE UPPER(codigo) = 'GLB' OR UPPER(descripcion) LIKE 'GLOBAL%'
     ORDER BY (UPPER(codigo) = 'GLB') DESC, id
     LIMIT 1`;
  if (!um) throw new ConflictException('No existe la unidad de medida Global (GLB) en el catálogo');
  return um.id;
}

async function asegurarProductosGlobales(
  sql: AlmacenSql,
  tx: Tx,
  categorias: ReadonlyMap<number, CategoriaRow>,
  idGlb: number,
): Promise<Map<number, number>> {
  const q = sqlTag(sql);
  const mapa = new Map<number, number>();
  for (const [idCat, cat] of categorias) {
    const code = codigoProductoGlobal(idCat);
    const desc = `SERVICIO GLOBAL - ${nombreDesdeCategoria(cat.descripcion, cat.codigo)}`.slice(0, 200);
    await q.run(tx)`
      INSERT INTO producto (codigo, descripcion, id_categoria, id_unidad_medida, tipo_producto, estado)
      VALUES (${code}::text, ${desc}::text, ${idCat}::int, ${idGlb}::int, 'SERVICIO', true)
      ON CONFLICT (codigo) DO NOTHING`;
    const [prod] = await q.rows<{ id: number }>({ id: I }, tx)`
      SELECT id FROM producto WHERE codigo = ${code}::text LIMIT 1`;
    if (prod) mapa.set(idCat, prod.id);
  }
  return mapa;
}
