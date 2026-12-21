import { Injectable } from '@nestjs/common';
import { ObrasHandler } from '../obras/obras.handler.js';
import { armarTablero, type Tablero } from '../shared/tablero.js';
import type { TableroQueryDto } from './tablero.dto.js';

/** Tablero de resultados (plan 18, F6): compara las obras entre sí con el mismo cálculo que el resultado por obra. */
@Injectable()
export class TableroHandler {
  constructor(private readonly obras: ObrasHandler) {}

  async tablero(q: TableroQueryDto): Promise<Tablero> {
    const { obras } = await this.obras.listar();
    return armarTablero(obras, { desde: q.desde, hasta: q.hasta, cliente: q.cliente, id_tipo_obra: q.id_tipo_obra });
  }
}
