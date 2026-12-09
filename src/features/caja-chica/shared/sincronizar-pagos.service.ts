import { Inject, Injectable } from '@nestjs/common';
import { DB, type Database } from '../../../prisma/prisma.module.js';
import { AlmacenSql, I, T, sqlTag } from '../../almacen/shared/almacen-sql.js';
import { estadoPago, saldosPago } from '../../tesoreria/shared/do-saldos-pago.js';

interface FilaPendiente {
  id: number;
  id_documento: number;
  total: string;
}

/**
 * La rendición aprobada genera un documento CCH que Tesorería programa y paga en su circuito. Cuando ese documento queda
 * pagado, la rendición pasa a «Pagada» y sus gastos quedan repuestos (el fondo recupera su saldo). Se revisa al leer.
 */
@Injectable()
export class SincronizarPagosService {
  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly sql: AlmacenSql,
  ) {}

  async sincronizar(): Promise<void> {
    const q = sqlTag(this.sql);
    const pendientes = await q.rows<FilaPendiente>({ id: I, id_documento: I, total: T })`
      SELECT r.id, r.id_documento_origen AS id_documento, d.total::text AS total
        FROM caja_rendicion r JOIN "documentosOrigen" d ON d.id = r.id_documento_origen
       WHERE r.estado::text = 'APROBADA' AND d.estado::text <> 'ANULADO'`;
    if (pendientes.length === 0) return;
    const saldos = await saldosPago(this.sql, pendientes.map((p) => p.id_documento));
    for (const p of pendientes) {
      const s = saldos.get(p.id_documento);
      if (!s || estadoPago(false, Number(p.total), 0, s) !== 'PAGADO') continue;
      const fecha = s.PROVEEDOR.ultimoPago;
      await this.db.transaction(async (tx) => {
        await sqlTag(this.sql).run(tx)`UPDATE caja_gasto SET repuesto = true WHERE id_rendicion = ${p.id}::int`;
        await sqlTag(this.sql).run(tx)`
          UPDATE caja_rendicion
             SET estado = 'PAGADA', pagado_por = 'Tesorería', pagado_en = COALESCE(NULLIF(${fecha ?? ''}::text, '')::date::timestamptz, now())
           WHERE id = ${p.id}::int AND estado::text = 'APROBADA'`;
      });
    }
  }
}
