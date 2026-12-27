#!/usr/bin/env -S node
import type { Contract as Start } from '../../snapshots/096f05e9a8e71c780cf0bfc7f810866ff9fb41ed88b5a0013c83e900ccf2ecdb/contract';
import startContract from '../../snapshots/096f05e9a8e71c780cf0bfc7f810866ff9fb41ed88b5a0013c83e900ccf2ecdb/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/3c3f38218a124dc0da47a04ea07a015733b3cd49097778f5868d4986c1bebfec/contract';
import endContract from '../../snapshots/3c3f38218a124dc0da47a04ea07a015733b3cd49097778f5868d4986c1bebfec/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addColumn({
        schema: 'public',
        table: 'ppto_DetalleItems',
        column: col('Acotacion', 'character varying(500)', {
          codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 500 } },
        }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'ppto_DetalleItems',
        column: col('Subtitulo', 'character varying(120)', {
          codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 120 } },
        }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'ppto_Plantillas_Items',
        column: col('Acotacion', 'character varying(500)', {
          codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 500 } },
        }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'ppto_Plantillas_Items',
        column: col('Subtitulo', 'character varying(120)', {
          codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 120 } },
        }),
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
