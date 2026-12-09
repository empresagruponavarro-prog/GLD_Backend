#!/usr/bin/env -S node
import type { Contract as Start } from '../../snapshots/68b9834d0721c527923dcedb48de4da6da9cd9bc12fe56098f943a6754f19d40/contract';
import startContract from '../../snapshots/68b9834d0721c527923dcedb48de4da6da9cd9bc12fe56098f943a6754f19d40/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/d3cc1c5888dc8618b9fc0e710e5a7b621b938b45a446aae2b2a3a0c3643b6a28/contract';
import endContract from '../../snapshots/d3cc1c5888dc8618b9fc0e710e5a7b621b938b45a446aae2b2a3a0c3643b6a28/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col, rawSql } from '@prisma/orm-postgres/migration';

/**
 * Numera una sola vez las órdenes que se registraron a mano sin número (plan 17, Q 3): por orden de registro y con los números
 * siguientes de su serie, que es la misma que usan la aprobación y Procura. Las que ya traen número no se tocan.
 */
function numerarOrdenesSinNumero(clase: 'ORDEN_COMPRA' | 'ORDEN_SERVICIO', serie: 'OC' | 'OS') {
  const sinNumero = `"clase_documento" = '${clase}' AND COALESCE("numero_documento", '') = '' AND COALESCE("numero_oc", '') = ''`;
  return rawSql({
    id: `data.compras-almacen-ajustes.numerar-${serie.toLowerCase()}`,
    label: `Numerar las ${serie} registradas sin número`,
    summary: `documentosOrigen.numero_documento y numero_oc con la serie ${serie}; avanza almacen_correlativo`,
    operationClass: 'data',
    target: { id: 'postgres', details: { schema: 'public', objectType: 'table', name: 'documentosOrigen' } },
    precheck: [],
    execute: [
      {
        description: `${serie} sin número, por orden de registro`,
        sql: `WITH base AS (
                SELECT "ultimo" FROM "public"."almacen_correlativo" WHERE "serie" = '${serie}' FOR UPDATE
              ), pend AS (
                SELECT "id", row_number() OVER (ORDER BY "id") AS rn FROM "public"."documentosOrigen" WHERE ${sinNumero}
              ), upd AS (
                UPDATE "public"."documentosOrigen" d
                   SET "numero_documento" = '${serie}-' || lpad((base."ultimo" + pend.rn)::text, 6, '0'),
                       "numero_oc" = '${serie}-' || lpad((base."ultimo" + pend.rn)::text, 6, '0')
                  FROM pend, base
                 WHERE d."id" = pend."id"
             RETURNING d."id"
              )
              UPDATE "public"."almacen_correlativo"
                 SET "ultimo" = "ultimo" + (SELECT count(*) FROM upd)
               WHERE "serie" = '${serie}'`,
        params: [],
      },
    ],
    postcheck: [
      {
        description: `ninguna ${serie} queda sin número`,
        sql: `SELECT NOT EXISTS (SELECT 1 FROM "public"."documentosOrigen" WHERE ${sinNumero}) AS "result"`,
        params: [],
      },
    ],
  });
}

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addColumn({
        schema: 'public',
        table: 'almacen_documento',
        column: col('factura_fecha', 'date', { codecRef: { codecId: 'pg/date-string@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'almacen_documento',
        column: col('factura_numero', 'character varying(30)', {
          codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 30 } },
        }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'almacen_documento',
        column: col('guia_remision', 'character varying(30)', {
          codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 30 } },
        }),
      }),
      numerarOrdenesSinNumero('ORDEN_COMPRA', 'OC'),
      numerarOrdenesSinNumero('ORDEN_SERVICIO', 'OS'),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
