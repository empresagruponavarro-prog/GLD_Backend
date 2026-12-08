#!/usr/bin/env -S node
import type { Contract as End } from '../../snapshots/603670ac6a7b20115af4364c824782a24a5c5a631c76285812a4966c76a20ef9/contract';
import endContract from '../../snapshots/603670ac6a7b20115af4364c824782a24a5c5a631c76285812a4966c76a20ef9/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/eb69bebb299ffabb1a1de0f65532753b9f85e2cd0f3e44daf3723d30ae933518/contract';
import startContract from '../../snapshots/eb69bebb299ffabb1a1de0f65532753b9f85e2cd0f3e44daf3723d30ae933518/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col, lit } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addColumn({
        schema: 'public',
        table: 'ppto_paquete',
        column: col('pago_simple', 'bool', {
          notNull: true,
          default: lit(false),
          codecRef: { codecId: 'pg/bool@1' },
        }),
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
