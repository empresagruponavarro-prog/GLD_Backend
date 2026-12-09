import { BadRequestException } from '@nestjs/common';
import { AlmacenSql, IN, T, sqlTag, type Tx } from '../../../almacen/shared/almacen-sql.js';
import { ESTADOS_APROBADOS, type EstadoPpto } from '../../aprobacion/estados.js';

/**
 * Plan 15 (RN-16 y RN-23): a un FUR o a un documento de origen registrado a mano se le imputa un paquete de un presupuesto **aprobado**
 * de su mismo centro de costo (400 `PAQUETE_INVALIDO` si no lo es).
 */
export async function exigirPaqueteDelCc(sql: AlmacenSql, idPaquete: number, idCentroCosto: number, tx?: Tx): Promise<void> {
  const q = sqlTag(sql);
  const [p] = await q.rows<{ id_cc: number | null; estado: string }>({ id_cc: IN, estado: T }, tx)`
    SELECT p.id_centro_costo AS id_cc, p.estado_ppto::text AS estado
      FROM ppto_paquete pq JOIN "ppto_Principal" p ON p.id = pq.id_presupuesto
     WHERE pq.id = ${idPaquete}::int`;
  const motivo = !p
    ? `El paquete ${idPaquete} no existe`
    : p.id_cc !== idCentroCosto
      ? `El paquete ${idPaquete} no es de un presupuesto de este centro de costo`
      : !ESTADOS_APROBADOS.includes(p.estado as EstadoPpto)
        ? `El paquete ${idPaquete} es de un presupuesto que no está aprobado`
        : null;
  if (motivo) throw new BadRequestException({ codigo: 'PAQUETE_INVALIDO', message: motivo });
}
