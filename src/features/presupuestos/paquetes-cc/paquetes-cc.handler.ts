import { Injectable } from '@nestjs/common';
import { AlmacenSql, I, IN, T, sqlTag } from '../../almacen/shared/almacen-sql.js';
import { contratistasDePaquetes } from '../../valorizaciones/shared/contratistas-de-paquete.js';
import type { PaqueteCcDto } from './paquetes-cc.dto.js';

@Injectable()
export class PaquetesCcHandler {
  constructor(private readonly sql: AlmacenSql) {}

  /** Paquetes de los presupuestos aprobados de una obra, para elegirlos en un FUR, un documento de origen (plan 15) o un gasto de caja chica (plan 23), con su contratista. */
  async listar(idCentroCosto: number): Promise<PaqueteCcDto[]> {
    const q = sqlTag(this.sql);
    const paquetes = await q.rows<Omit<PaqueteCcDto, 'contratistas'>>({ id: I, codigo: T, nombre: T, presupuesto: T, id_categoria: IN })`
      SELECT pq.id, pq.id_categoria, pq.codigo::text AS codigo, pq.nombre::text AS nombre, p."IdPresupuesto"::text AS presupuesto
        FROM ppto_paquete pq JOIN "ppto_Principal" p ON p.id = pq.id_presupuesto
       WHERE p.id_centro_costo = ${idCentroCosto}::int AND p.estado_ppto::text IN ('APROBADO', 'ENTREGADO', 'LIQUIDADO')
       ORDER BY p.id, pq.orden, pq.id`;
    const contratistas = await contratistasDePaquetes(this.sql, paquetes.map((p) => p.id));
    return paquetes.map((p) => ({ ...p, contratistas: contratistas.get(p.id) ?? [] }));
  }
}
