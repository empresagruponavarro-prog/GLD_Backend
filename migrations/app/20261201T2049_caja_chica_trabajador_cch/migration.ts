#!/usr/bin/env -S node
import type { Contract as Start } from '../../snapshots/5a2b7d05672ece5cbf8c545127fbd911d2b07adb111b1932f75050465abdc638/contract';
import startContract from '../../snapshots/5a2b7d05672ece5cbf8c545127fbd911d2b07adb111b1932f75050465abdc638/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/e0bbcd158b8a9d27e1dc426e5487d504a2821550dfb94e332b728bb0e2585147/contract';
import endContract from '../../snapshots/e0bbcd158b8a9d27e1dc426e5487d504a2821550dfb94e332b728bb0e2585147/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col, rawSql } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      // La caja chica era una prueba sin datos reales: el responsable pasa de usuario a trabajador, así que se vacían las tablas antes.
      rawSql({
        id: 'data.caja_chica.vaciar_prueba',
        label: 'Vaciar los datos de prueba de caja chica',
        summary: 'El responsable del fondo pasa de usuario a trabajador',
        operationClass: 'data',
        target: { id: 'postgres', details: { schema: 'public', objectType: 'table', name: 'caja_fondo' } },
        precheck: [],
        execute: [
          { description: 'Vacía gastos, rendiciones, ajustes y fondos de prueba', sql: 'TRUNCATE "public"."caja_gasto", "public"."caja_rendicion", "public"."caja_fondo_ajuste", "public"."caja_fondo" RESTART IDENTITY', params: [] },
        ],
        postcheck: [],
      }),
      this.dropIndex({
        schema: 'public',
        table: 'caja_fondo',
        index: 'caja_fondo_id_responsable_idx_f28b2d33',
      }),
      this.dropColumn({ schema: 'public', table: 'caja_fondo', column: 'id_responsable' }),
      this.addColumn({
        schema: 'public',
        table: 'caja_gasto',
        column: col('adjunto_nombre', 'character varying(200)', {
          codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 200 } },
        }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'caja_rendicion',
        column: col('id_documento_origen', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'caja_rendicion',
        column: col('numero_documento', 'character varying(20)', {
          codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 20 } },
        }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'caja_fondo',
        column: col('id_trabajador', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
      }),
      this.setNotNull({ schema: 'public', table: 'caja_fondo', column: 'id_trabajador' }),
      this.createIndex({
        schema: 'public',
        table: 'caja_fondo',
        index: 'caja_fondo_id_trabajador_idx_efbff78d',
        columns: ['id_trabajador'],
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
