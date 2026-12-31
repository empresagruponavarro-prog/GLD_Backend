#!/usr/bin/env -S node
import type { Contract as Start } from '../../snapshots/40ebbf330dc28f49a24bfe06d44f6f43a8a43f3d2bd3b6d7fc8766d732a2ad7e/contract';
import startContract from '../../snapshots/40ebbf330dc28f49a24bfe06d44f6f43a8a43f3d2bd3b6d7fc8766d732a2ad7e/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/902fb18280739170ac375f7efbd72cab5f1a4f387fb44c168f22029a238da428/contract';
import endContract from '../../snapshots/902fb18280739170ac375f7efbd72cab5f1a4f387fb44c168f22029a238da428/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addColumn({
        schema: 'public',
        table: 'activo_fijo',
        column: col('factura_compra', 'character varying(60)', {
          codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 60 } },
        }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'activo_fijo',
        column: col('fecha_compra', 'date', { codecRef: { codecId: 'pg/date-string@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'activo_fijo',
        column: col('nro_pecosa', 'character varying(30)', {
          codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 30 } },
        }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'activo_fijo',
        column: col('valor_libros', 'numeric', { codecRef: { codecId: 'pg/numeric@1' } }),
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
