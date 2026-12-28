import { Inject, Injectable } from '@nestjs/common';
import { DB, type Database } from '../../../prisma/prisma.module.js';
import { AlmacenSql, I, T, sqlTag } from '../../almacen/shared/almacen-sql.js';
import { estadoPago, saldosPago } from '../../tesoreria/shared/do-saldos-pago.js';

interface FilaPendiente {
  id: number;
  id_documento: number;
  total: string;
  estado: string;
}

/**
 * La rendición aprobada genera un documento CCH por empresa que Tesorería programa y paga en su circuito. Cuando **todos** quedan
 * pagados, la rendición pasa a «Pagada» y sus gastos quedan repuestos (el fondo recupera su saldo). Se revisa al leer.
 */
@Injectable()
export class SincronizarPagosService {
  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly sql: AlmacenSql,
  ) {}

  async sincronizar(): Promise<void> {
    const q = sqlTag(this.sql);
    const pendientes = await q.rows<FilaPendiente>({ id: I, id_documento: I, total: T, estado: T })`
      SELECT r.id, rd.id_documento_origen AS id_documento, d.total::text AS total, d.estado::text AS estado
        FROM caja_rendicion r
             JOIN caja_rendicion_documento rd ON rd.id_rendicion = r.id
             JOIN "documentosOrigen" d ON d.id = rd.id_documento_origen
       WHERE r.estado::text = 'APROBADA'`;
    if (pendientes.length === 0) return;
    const saldos = await saldosPago(this.sql, pendientes.map((p) => p.id_documento));
    for (const id of new Set(pendientes.map((p) => p.id))) {
      const documentos = pendientes.filter((p) => p.id === id);
      const pagado = documentos.every((p) => {
        const s = saldos.get(p.id_documento);
        return p.estado !== 'ANULADO' && s !== undefined && estadoPago(false, Number(p.total), 0, s) === 'PAGADO';
      });
      if (!pagado) continue;
      const fecha = documentos.map((p) => saldos.get(p.id_documento)?.PROVEEDOR.ultimoPago ?? '').sort().at(-1) ?? '';
      await this.db.transaction(async (tx) => {
        // Modelo nuevo: el gasto no se «repone» (la apertura ya se pagó entera); solo se cierra el pago del exceso.
        await sqlTag(this.sql).run(tx)`
          UPDATE caja_gasto SET repuesto = true
           WHERE id_rendicion = ${id}::int AND NOT EXISTS (SELECT 1 FROM caja_fondo f WHERE f.id = caja_gasto.id_fondo AND f.modelo::text = 'NUEVO')`;
        await sqlTag(this.sql).run(tx)`
          UPDATE caja_rendicion
             SET estado = 'PAGADA', pagado_por = 'Tesorería', pagado_en = COALESCE(NULLIF(${fecha}::text, '')::date::timestamptz, now())
           WHERE id = ${id}::int AND estado::text = 'APROBADA'`;
      });
    }
  }
}
