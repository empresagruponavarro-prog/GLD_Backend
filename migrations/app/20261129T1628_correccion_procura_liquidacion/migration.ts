#!/usr/bin/env -S node
import type { Contract as End } from '../../snapshots/4b913d2781fcb9bd890286560cd8a4edfd1b530ba976dbae2143a00cc15f3555/contract';
import endContract from '../../snapshots/4b913d2781fcb9bd890286560cd8a4edfd1b530ba976dbae2143a00cc15f3555/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/c68ada4968bf2e7af570af73116f88ec10111b58055f0ffd63c08e04de23283e/contract';
import startContract from '../../snapshots/c68ada4968bf2e7af570af73116f88ec10111b58055f0ffd63c08e04de23283e/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col, lit, rawSql } from '@prisma/orm-postgres/migration';

/**
 * Plan 14 · F1 — La liquidación financiera pasa a calcularse sobre el Meta. Agrega la caja chica y la marca «incluye IGV», y rehace
 * subtotal, IGV y total de los presupuestos **todavía editables** cuyo costo directo Meta difiere del Base (el mismo cálculo de
 * `presupuestos/shared/liquidacion.ts`). Los aprobados, entregados, liquidados y anulados conservan su total (RC-05); los editables
 * sin Meta propio no cambian. Idempotente: solo toca filas cuyo resultado es distinto.
 */
const CALCULO = `
  SELECT m."id", m."gg", m."ut", m."sub", round(m."sub" * 0.18, 2) AS "igv", m."sub" + round(m."sub" * 0.18, 2) AS "total"
    FROM (
      SELECT x."id", x."gg", x."ut",
             greatest(0, round(x."cd" + x."gg" + x."ut" + x."viaticos" + x."caja" - x."dscto", 2)) AS "sub"
        FROM (
          SELECT p."id", p."CostoDirectoMeta" AS "cd",
                 round(CASE WHEN COALESCE(p."GGPorcentaje", 0) > 0 THEN p."CostoDirectoMeta" * p."GGPorcentaje" / 100
                            ELSE COALESCE(p."GastosGenerales", 0) END, 2) AS "gg",
                 round(CASE WHEN COALESCE(p."UtiliPorcentaje", 0) > 0 THEN p."CostoDirectoMeta" * p."UtiliPorcentaje" / 100
                            ELSE COALESCE(p."Utilidad", 0) END, 2) AS "ut",
                 COALESCE(p."Viaticos", 0) AS "viaticos", COALESCE(p."CajaChica", 0) AS "caja", COALESCE(p."DsctoComercial", 0) AS "dscto"
            FROM "public"."ppto_Principal" p
           WHERE p."estado_ppto" IN ('EN_DESARROLLO', 'EN_REVISION', 'OBSERVADO')
             AND p."IncluyeIgv"
             AND p."CostoDirectoMeta" IS NOT NULL
             AND p."CostoDirectoMeta" IS DISTINCT FROM p."CostoDirecto"
        ) x
    ) m`;

const DISTINTOS = `(p."GastosGenerales", p."Utilidad", p."SubTotalSinIGV", p."IGV", p."Total")
  IS DISTINCT FROM (n."gg", n."ut", n."sub", n."igv", n."total")`;

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addColumn({
        schema: 'public',
        table: 'ppto_Principal',
        column: col('CajaChica', 'numeric', { codecRef: { codecId: 'pg/numeric@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'ppto_Principal',
        column: col('IncluyeIgv', 'bool', {
          notNull: true,
          default: lit(true),
          codecRef: { codecId: 'pg/bool@1' },
        }),
      }),
      rawSql({
        id: 'data.correccion-procura.liquidacion-sobre-meta',
        label: 'Rehace la liquidación de los presupuestos editables sobre su Meta',
        summary: 'ppto_Principal: gastos generales, utilidad, subtotal, IGV y total',
        operationClass: 'data',
        target: { id: 'postgres', details: { schema: 'public', objectType: 'table', name: 'ppto_Principal' } },
        precheck: [],
        execute: [
          {
            description: 'presupuestos editables con Meta distinto del Base: la liquidación va sobre el Meta',
            sql: `UPDATE "public"."ppto_Principal" p
                     SET "GastosGenerales" = n."gg", "Utilidad" = n."ut", "SubTotalSinIGV" = n."sub", "IGV" = n."igv", "Total" = n."total"
                    FROM (${CALCULO}) n
                   WHERE p."id" = n."id" AND ${DISTINTOS}`,
            params: [],
          },
        ],
        postcheck: [
          {
            description: 'ningún presupuesto editable queda con la liquidación calculada sobre el Base',
            sql: `SELECT NOT EXISTS (
                    SELECT 1 FROM "public"."ppto_Principal" p JOIN (${CALCULO}) n ON n."id" = p."id" WHERE ${DISTINTOS}
                  ) AS "result"`,
            params: [],
          },
        ],
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
