#!/usr/bin/env -S node
import type { Contract as End } from '../../snapshots/43346d2fc6dcfa63894ed34b1d408615e71a7126ec5575f2d34d5252bff7f339/contract';
import endContract from '../../snapshots/43346d2fc6dcfa63894ed34b1d408615e71a7126ec5575f2d34d5252bff7f339/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/902fb18280739170ac375f7efbd72cab5f1a4f387fb44c168f22029a238da428/contract';
import startContract from '../../snapshots/902fb18280739170ac375f7efbd72cab5f1a4f387fb44c168f22029a238da428/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col, lit } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addColumn({
        schema: 'public',
        table: 'caja_fondo',
        column: col('id_documento_apertura', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'caja_fondo',
        column: col('modelo', 'text', {
          notNull: true,
          default: lit('ANTERIOR'),
          codecRef: { codecId: 'pg/text@1' },
        }),
      }),
      this.addCheckConstraint({
        schema: 'public',
        table: 'caja_fondo',
        constraint: 'caja_fondo_modelo_check_851615bb',
        expression: "\"modelo\" IN ('ANTERIOR', 'NUEVO')",
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
