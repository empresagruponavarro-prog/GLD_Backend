#!/usr/bin/env -S node
import type { Contract as Start } from '../../snapshots/789ecbd62c75f699a93a55e4cfb406987728e84a2e8ac80cc82477398a1b9371/contract';
import startContract from '../../snapshots/789ecbd62c75f699a93a55e4cfb406987728e84a2e8ac80cc82477398a1b9371/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/c68ada4968bf2e7af570af73116f88ec10111b58055f0ffd63c08e04de23283e/contract';
import endContract from '../../snapshots/c68ada4968bf2e7af570af73116f88ec10111b58055f0ffd63c08e04de23283e/contract.json' with { type: 'json' };
import {
  Migration,
  MigrationCLI,
  checkExpression,
  col,
  fn,
  lit,
  primaryKey,
  rawSql,
} from '@prisma/orm-postgres/migration';

/**
 * Plan 13 · Procura — esquema y datos en el mismo paquete (las migraciones de datos `from = to` no corren con `db migrate --to <hash>`).
 *  - Módulo de permisos `procura` (44.º): «ver» para los roles que ven Presupuestos; el resto, solo el Administrador (D-13).
 *  - Lo ya cotizado por subpartida pasa a un paquete por subpartida, con sus ítems y cotizaciones (D-15).
 *  - Presupuestos aprobados o cerrados: sus ganadores quedan como confirmados. Presupuestos en edición: sus ganadores pasan a
 *    propuestas y se anulan los FUR de adjudicación con órdenes provisionales (ya no se adjudica antes de aprobar).
 */
const EN_EDICION = `('EN_DESARROLLO', 'EN_REVISION', 'OBSERVADO')`;

/** FUR de adjudicación vigentes, de presupuestos en edición, cuyas órdenes vigentes son todas provisionales. */
const FUR_PROVISIONALES = `
  SELECT r."id" FROM "public"."requerimiento" r
    JOIN "public"."ppto_Principal" p ON p."id" = r."id_ppto_principal"
   WHERE r."origen" = 'PPTO_ADJUDICACION' AND r."estado" NOT IN ('ANULADO', 'RECHAZADO') AND p."estado_ppto" IN ${EN_EDICION}
     AND EXISTS (SELECT 1 FROM "public"."documentosOrigen" d WHERE d."id_requerimiento" = r."id" AND d."estado" = 'PROVISIONAL')
     AND NOT EXISTS (SELECT 1 FROM "public"."documentosOrigen" d WHERE d."id_requerimiento" = r."id" AND d."estado" NOT IN ('PROVISIONAL', 'ANULADO'))`;

/** FUR de adjudicación cuyas líneas caen todas en un mismo paquete. */
const FUR_DE_UN_PAQUETE = `
  SELECT rd."id_requerimiento" AS id_requerimiento, min(i."id_paquete") AS id_paquete
    FROM "public"."requerimiento_detalle" rd
    LEFT JOIN "public"."ppto_DetalleItems" i ON i."id" = rd."id_ppto_item"
   GROUP BY rd."id_requerimiento"
  HAVING count(*) = count(i."id_paquete") AND count(DISTINCT i."id_paquete") = 1`;

const MOTIVO = 'ANULADO: Procura (plan 13): se cotiza después de aprobar el presupuesto';

const dato = (id: string, label: string, tabla: string, sql: string[], postcheck: string) =>
  rawSql({
    id,
    label,
    summary: label,
    operationClass: 'data',
    target: { id: 'postgres', details: { schema: 'public', objectType: 'table', name: tabla } },
    precheck: [],
    execute: sql.map((s) => ({ description: label, sql: s, params: [] })),
    postcheck: [{ description: `verify ${label}`, sql: postcheck, params: [] }],
  });

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.createTable({
        schema: 'public',
        table: 'ppto_paquete',
        columns: [
          col('codigo', 'character varying(10)', {
            notNull: true,
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 10 } },
          }),
          col('comentario_propuesta', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('confirmado_en', 'timestamptz', {
            codecRef: { codecId: 'pg/timestamptz-temporal@1' },
          }),
          col('confirmado_por', 'character varying(255)', {
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 255 } },
          }),
          col('creado_por', 'character varying(255)', {
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 255 } },
          }),
          col('created_at', 'timestamptz', {
            notNull: true,
            default: fn('now()'),
            codecRef: { codecId: 'pg/timestamptz-temporal@1' },
          }),
          col('id', 'SERIAL', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('id_area', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
          col('id_categoria', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
          col('id_cotizacion_propuesta', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
          col('id_paquete_origen', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
          col('id_presupuesto', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('modalidad', 'text', {
            notNull: true,
            default: lit('COTIZA'),
            codecRef: { codecId: 'pg/text@1' },
          }),
          col('motivo_observacion', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('nombre', 'character varying(120)', {
            notNull: true,
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 120 } },
          }),
          col('observacion', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('observado_en', 'timestamptz', {
            codecRef: { codecId: 'pg/timestamptz-temporal@1' },
          }),
          col('observado_por', 'character varying(255)', {
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 255 } },
          }),
          col('orden', 'int4', {
            notNull: true,
            default: lit(0),
            codecRef: { codecId: 'pg/int4@1' },
          }),
          col('propuesto_en', 'timestamptz', {
            codecRef: { codecId: 'pg/timestamptz-temporal@1' },
          }),
          col('propuesto_por', 'character varying(255)', {
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 255 } },
          }),
          col('updated_at', 'timestamptz', {
            notNull: true,
            default: fn('now()'),
            codecRef: { codecId: 'pg/timestamptz-temporal@1' },
          }),
        ],
        constraints: [
          primaryKey(['id']),
          checkExpression(
            'ppto_paquete_modalidad_check_29b80e99',
            "\"modalidad\" IN ('COTIZA', 'PERSONAL_PROPIO', 'OTRA_AREA')",
          ),
        ],
      }),
      this.addColumn({
        schema: 'public',
        table: 'ppto_DetalleItems',
        column: col('id_paquete', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'ppto_cotizacion',
        column: col('id_paquete', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'requerimiento',
        column: col('id_ppto_paquete', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
      }),
      this.dropNotNull({ schema: 'public', table: 'ppto_cotizacion', column: 'id_detalle_fase' }),
      this.addUnique({
        schema: 'public',
        table: 'ppto_cotizacion',
        constraint: 'ppto_cotizacion_id_paquete_id_proveedor_key',
        columns: ['id_paquete', 'id_proveedor'],
      }),
      this.addUnique({
        schema: 'public',
        table: 'ppto_paquete',
        constraint: 'ppto_paquete_id_presupuesto_codigo_key',
        columns: ['id_presupuesto', 'codigo'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'ppto_DetalleItems',
        index: 'ppto_DetalleItems_id_paquete_idx_8ad43c5c',
        columns: ['id_paquete'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'ppto_cotizacion',
        index: 'ppto_cotizacion_id_paquete_idx_8ad43c5c',
        columns: ['id_paquete'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'ppto_paquete',
        index: 'ppto_paquete_id_area_idx_2da0f6a6',
        columns: ['id_area'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'ppto_paquete',
        index: 'ppto_paquete_id_categoria_idx_dc879264',
        columns: ['id_categoria'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'ppto_paquete',
        index: 'ppto_paquete_id_cotizacion_propuesta_idx_be35d7e8',
        columns: ['id_cotizacion_propuesta'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'ppto_paquete',
        index: 'ppto_paquete_id_paquete_origen_idx_8b87f4ad',
        columns: ['id_paquete_origen'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'ppto_paquete',
        index: 'ppto_paquete_id_presupuesto_idx_c44c4c50',
        columns: ['id_presupuesto'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'requerimiento',
        index: 'requerimiento_id_ppto_paquete_idx_0712a876',
        columns: ['id_ppto_paquete'],
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'ppto_paquete',
        foreignKey: {
          name: 'ppto_paquete_id_presupuesto_fkey',
          columns: ['id_presupuesto'],
          references: { schema: 'public', table: 'ppto_Principal', columns: ['id'] },
          onDelete: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'ppto_paquete',
        foreignKey: {
          name: 'ppto_paquete_id_categoria_fkey',
          columns: ['id_categoria'],
          references: { schema: 'public', table: 'categoria', columns: ['id'] },
          onDelete: 'setNull',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'ppto_paquete',
        foreignKey: {
          name: 'ppto_paquete_id_area_fkey',
          columns: ['id_area'],
          references: { schema: 'public', table: 'area', columns: ['id'] },
          onDelete: 'setNull',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'ppto_paquete',
        foreignKey: {
          name: 'ppto_paquete_id_cotizacion_propuesta_fkey',
          columns: ['id_cotizacion_propuesta'],
          references: { schema: 'public', table: 'ppto_cotizacion', columns: ['id'] },
          onDelete: 'setNull',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'ppto_paquete',
        foreignKey: {
          name: 'ppto_paquete_id_paquete_origen_fkey',
          columns: ['id_paquete_origen'],
          references: { schema: 'public', table: 'ppto_paquete', columns: ['id'] },
          onDelete: 'setNull',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'ppto_DetalleItems',
        foreignKey: {
          name: 'ppto_DetalleItems_id_paquete_fkey',
          columns: ['id_paquete'],
          references: { schema: 'public', table: 'ppto_paquete', columns: ['id'] },
          onDelete: 'setNull',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'ppto_cotizacion',
        foreignKey: {
          name: 'ppto_cotizacion_id_paquete_fkey',
          columns: ['id_paquete'],
          references: { schema: 'public', table: 'ppto_paquete', columns: ['id'] },
          onDelete: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'requerimiento',
        foreignKey: {
          name: 'requerimiento_id_ppto_paquete_fkey',
          columns: ['id_ppto_paquete'],
          references: { schema: 'public', table: 'ppto_paquete', columns: ['id'] },
          onDelete: 'setNull',
        },
      }),
      dato(
        'data.modulo.procura',
        'Módulo «Procura» (44.º); «ver» para los roles que ven Presupuestos',
        'modulo',
        [
          `INSERT INTO "public"."modulo" ("clave", "nombre", "grupo", "ruta", "orden", "admite_aprobar", "admite_anular")
         VALUES ('procura', 'Procura', 'Proyectos', '/procura', 44, true, false)
         ON CONFLICT ("clave") DO NOTHING`,
          `INSERT INTO "public"."rol_permiso" ("rol_id", "modulo_id", "ver", "crear", "editar", "eliminar", "aprobar", "anular")
         SELECT rp."rol_id", n."id", true, false, false, false, false, false
           FROM "public"."rol_permiso" rp
           JOIN "public"."modulo" m ON m."id" = rp."modulo_id" AND m."clave" = 'presupuestos'
          CROSS JOIN "public"."modulo" n
          WHERE n."clave" = 'procura' AND rp."ver"
         ON CONFLICT ("rol_id", "modulo_id") DO NOTHING`,
        ],
        `SELECT EXISTS (SELECT 1 FROM "public"."modulo" WHERE "clave" = 'procura') AS "result"`,
      ),
      dato(
        'data.procura.paquetes_de_lo_cotizado',
        'Un paquete por subpartida ya cotizada, con sus ítems y cotizaciones',
        'ppto_paquete',
        [
          `DO $$
DECLARE r record; v_id integer;
BEGIN
  FOR r IN
    SELECT x.id_presupuesto, x.id_subfase,
           CASE WHEN count(*) OVER (PARTITION BY x.id_presupuesto, x.nombre) > 1 AND x.fase IS NOT NULL THEN x.nombre || ' - ' || x.fase ELSE x.nombre END AS nombre,
           row_number() OVER (PARTITION BY x.id_presupuesto ORDER BY x.id_fase, x.id_subfase) AS n
      FROM (
        SELECT DISTINCT q."id_presupuesto" AS id_presupuesto, c."id" AS id_subfase, df."id" AS id_fase,
               COALESCE(NULLIF(btrim(fc."Descripcion"), ''), 'SUBPARTIDA ' || c."id")::text AS nombre,
               COALESCE(f."FaseProyecto", df."IdpptoFase")::text AS fase
          FROM "public"."ppto_cotizacion" q
          JOIN "public"."ppto_DetalleFasesCate" c ON c."id" = q."id_detalle_categoria"
          LEFT JOIN "public"."ppto_DetalleFases" df ON df."IdPresupuestoDetalle" = c."IdPresupuestoDetalle"
          LEFT JOIN "public"."ppto_Fases" f ON f."IdpptoFase" = df."IdpptoFase"
          LEFT JOIN "public"."ppto_FasesCategorias" fc ON fc."IdpptoFaseCategoria" = c."IdpptoFaseCategoria"
         WHERE q."id_paquete" IS NULL
      ) x
     ORDER BY x.id_presupuesto, n
  LOOP
    INSERT INTO "public"."ppto_paquete" ("id_presupuesto", "codigo", "nombre", "id_categoria", "orden", "creado_por")
    VALUES (r.id_presupuesto, 'PQ-' || lpad(r.n::text, greatest(2, length(r.n::text)), '0'), left(r.nombre, 120),
            (SELECT pr."id_categoria" FROM "public"."ppto_DetalleItems" i JOIN "public"."producto" pr ON pr."id" = i."id_producto"
              WHERE i."id_detalle_categoria" = r.id_subfase ORDER BY i."CostoTotalMeta" DESC, i."id" LIMIT 1),
            r.n, 'MIGRACION')
    RETURNING "id" INTO v_id;
    UPDATE "public"."ppto_DetalleItems" SET "id_paquete" = v_id WHERE "id_detalle_categoria" = r.id_subfase AND "id_paquete" IS NULL;
    UPDATE "public"."ppto_cotizacion" SET "id_paquete" = v_id WHERE "id_detalle_categoria" = r.id_subfase AND "id_paquete" IS NULL;
  END LOOP;
END $$`,
        ],
        `SELECT NOT EXISTS (SELECT 1 FROM "public"."ppto_cotizacion" WHERE "id_detalle_categoria" IS NOT NULL AND "id_paquete" IS NULL) AS "result"`,
      ),
      dato(
        'data.procura.fur_de_paquete',
        'Cada FUR de adjudicación de un solo paquete queda ligado a él',
        'requerimiento',
        [
          `UPDATE "public"."requerimiento" r SET "id_ppto_paquete" = x.id_paquete
           FROM (${FUR_DE_UN_PAQUETE}) x
          WHERE r."id" = x.id_requerimiento AND r."origen" = 'PPTO_ADJUDICACION' AND r."id_ppto_paquete" IS NULL`,
        ],
        `SELECT NOT EXISTS (SELECT 1 FROM "public"."requerimiento" r JOIN (${FUR_DE_UN_PAQUETE}) x ON x.id_requerimiento = r."id"
          WHERE r."origen" = 'PPTO_ADJUDICACION' AND r."id_ppto_paquete" IS NULL) AS "result"`,
      ),
      dato(
        'data.procura.confirmados',
        'Presupuestos aprobados o cerrados: sus ganadores quedan como confirmados',
        'ppto_paquete',
        [
          `UPDATE "public"."ppto_paquete" pq SET "confirmado_por" = g.por, "confirmado_en" = g.en
           FROM (SELECT i."id_paquete" AS id_paquete, COALESCE(max(i."adjudicado_por"), 'MIGRACION') AS por,
                        COALESCE(max(i."fecha_adjudicacion"), now()) AS en
                   FROM "public"."ppto_DetalleItems" i
                  WHERE i."id_paquete" IS NOT NULL AND i."id_ppto_cot_detalle_ganadora" IS NOT NULL
                  GROUP BY i."id_paquete") g, "public"."ppto_Principal" p
          WHERE pq."id" = g.id_paquete AND p."id" = pq."id_presupuesto" AND p."estado_ppto" NOT IN ${EN_EDICION} AND pq."confirmado_en" IS NULL`,
        ],
        `SELECT NOT EXISTS (SELECT 1 FROM "public"."ppto_paquete" pq
           JOIN "public"."ppto_Principal" p ON p."id" = pq."id_presupuesto" AND p."estado_ppto" NOT IN ${EN_EDICION}
           JOIN "public"."ppto_DetalleItems" i ON i."id_paquete" = pq."id" AND i."id_ppto_cot_detalle_ganadora" IS NOT NULL
          WHERE pq."confirmado_en" IS NULL) AS "result"`,
      ),
      dato(
        'data.procura.anular_provisionales',
        'Presupuestos en edición: se anulan los FUR de adjudicación con órdenes provisionales',
        'requerimiento',
        [
          `INSERT INTO "public"."requerimiento_evento" ("id_requerimiento", "accion", "estado_anterior", "estado_nuevo", "comentario")
         SELECT r."id", 'ANULAR', r."estado", 'ANULADO', '${MOTIVO}'
           FROM "public"."requerimiento" r WHERE r."id" IN (${FUR_PROVISIONALES})`,
          // Un solo enunciado: la selección se toma antes de anular el FUR y sus órdenes.
          `WITH sel AS (${FUR_PROVISIONALES}),
              fur AS (UPDATE "public"."requerimiento" SET "estado" = 'ANULADO' WHERE "id" IN (SELECT "id" FROM sel) RETURNING "id")
         UPDATE "public"."documentosOrigen" d
            SET "estado" = 'ANULADO', "comentarios" = COALESCE(d."comentarios" || chr(10), '') || '${MOTIVO}'
          WHERE d."id_requerimiento" IN (SELECT "id" FROM fur) AND d."estado" = 'PROVISIONAL'`,
        ],
        `SELECT NOT EXISTS (${FUR_PROVISIONALES}) AS "result"`,
      ),
      dato(
        'data.procura.propuestas',
        'Presupuestos en edición: sus ganadores pasan a propuestas pendientes de confirmar',
        'ppto_paquete',
        [
          `UPDATE "public"."ppto_paquete" pq
            SET "id_cotizacion_propuesta" = g.id_cotizacion, "propuesto_por" = g.por, "propuesto_en" = g.en, "comentario_propuesta" = g.comentario
           FROM (SELECT DISTINCT ON (i."id_paquete") i."id_paquete" AS id_paquete, d."id_cotizacion" AS id_cotizacion,
                        COALESCE(i."adjudicado_por", 'MIGRACION') AS por, COALESCE(i."fecha_adjudicacion", now()) AS en,
                        i."comentario_adjudicacion" AS comentario,
                        count(*) OVER (PARTITION BY i."id_paquete", d."id_cotizacion") AS n
                   FROM "public"."ppto_DetalleItems" i
                   JOIN "public"."ppto_cotizacion_detalle" d ON d."id" = i."id_ppto_cot_detalle_ganadora"
                   JOIN "public"."ppto_cotizacion" q ON q."id" = d."id_cotizacion" AND q."id_paquete" = i."id_paquete"
                  ORDER BY i."id_paquete", n DESC, d."id_cotizacion") g, "public"."ppto_Principal" p
          WHERE pq."id" = g.id_paquete AND p."id" = pq."id_presupuesto" AND p."estado_ppto" IN ${EN_EDICION}`,
          `UPDATE "public"."ppto_DetalleItems" i
            SET "id_ppto_cot_detalle_ganadora" = NULL, "adjudicado_por" = NULL, "fecha_adjudicacion" = NULL, "comentario_adjudicacion" = NULL
           FROM "public"."ppto_paquete" pq, "public"."ppto_Principal" p
          WHERE i."id_paquete" = pq."id" AND p."id" = pq."id_presupuesto" AND p."estado_ppto" IN ${EN_EDICION}
            AND i."id_ppto_cot_detalle_ganadora" IS NOT NULL`,
        ],
        `SELECT NOT EXISTS (SELECT 1 FROM "public"."ppto_DetalleItems" i
           JOIN "public"."ppto_paquete" pq ON pq."id" = i."id_paquete"
           JOIN "public"."ppto_Principal" p ON p."id" = pq."id_presupuesto" AND p."estado_ppto" IN ${EN_EDICION}
          WHERE i."id_ppto_cot_detalle_ganadora" IS NOT NULL) AS "result"`,
      ),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
