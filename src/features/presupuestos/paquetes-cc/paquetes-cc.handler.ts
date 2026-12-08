import { Injectable } from '@nestjs/common';
import { AlmacenSql, I, T, sqlTag } from '../../almacen/shared/almacen-sql.js';
import type { PaqueteCcDto } from './paquetes-cc.dto.js';

@Injectable()
export class PaquetesCcHandler {
  constructor(private readonly sql: AlmacenSql) {}

  /** Paquetes de los presupuestos aprobados de una obra, para elegirlos en un FUR o en un documento de origen (plan 15). */
  async listar(idCentroCosto: number): Promise<PaqueteCcDto[]> {
    const q = sqlTag(this.sql);
    return q.rows<PaqueteCcDto>({ id: I, codigo: T, nombre: T, presupuesto: T })`
      SELECT pq.id, pq.codigo::text AS codigo, pq.nombre::text AS nombre, p."IdPresupuesto"::text AS presupuesto
        FROM ppto_paquete pq JOIN "ppto_Principal" p ON p.id = pq.id_presupuesto
       WHERE p.id_centro_costo = ${idCentroCosto}::int AND p.estado_ppto::text IN ('APROBADO', 'ENTREGADO', 'LIQUIDADO')
       ORDER BY p.id, pq.orden, pq.id`;
  }
}
