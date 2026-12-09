import { Injectable } from '@nestjs/common';
import { AlmacenSql } from '../../almacen/shared/almacen-sql.js';
import { ConversorSoles } from '../../tesoreria/shared/conversor-soles.js';
import { cargarGastoPropio, cargarOrdenesCompartidas, cargarTiendas } from '../fuentes/gastos-tienda.js';
import { armarGastosTienda, type GastosTienda } from '../shared/gastos-tienda.js';
import type { GastosTiendaQueryDto } from './gastos-tienda.dto.js';

export interface InformeGastosTienda extends GastosTienda {
  desde: string | null;
  hasta: string | null;
  /** Importes en otra moneda sin tipo de cambio: no están en las sumas. */
  importes_sin_tipo_cambio: number;
}

/** Informe de gastos por tienda (plan 18, F6; «RAD 415»): lo que compartieron las tiendas pedidas y lo que cargó cada una. */
@Injectable()
export class GastosTiendaHandler {
  constructor(private readonly sql: AlmacenSql) {}

  async informe(q: GastosTiendaQueryDto): Promise<InformeGastosTienda> {
    // Sin repetir y en el orden en que se pidieron: ese es el orden de las columnas.
    const pedidos = [...new Set(q.cc.split(',').map(Number))];
    const rango = { desde: q.desde, hasta: q.hasta };
    const conversor = new ConversorSoles(this.sql);
    const tiendas = await cargarTiendas(this.sql, pedidos);
    const ids = tiendas.map((t) => t.id_centro_costo);
    const [compartidas, propios] = await Promise.all([
      cargarOrdenesCompartidas(this.sql, ids, rango, conversor),
      cargarGastoPropio(this.sql, ids, rango, conversor),
    ]);
    return {
      ...armarGastosTienda(tiendas, compartidas, propios),
      desde: q.desde ?? null,
      hasta: q.hasta ?? null,
      importes_sin_tipo_cambio: conversor.sinTipoCambio,
    };
  }
}
