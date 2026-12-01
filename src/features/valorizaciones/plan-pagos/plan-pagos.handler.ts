import { BadRequestException, Injectable } from '@nestjs/common';
import { AlmacenSql } from '../../almacen/shared/almacen-sql.js';
import { calcularMontosDocumento } from '../../documentos/shared/documento-origen-insert.js';
import { hoyLima } from '../../operaciones-obra/shared/obra-shared.js';
import { preciosOferta } from '../../requerimientos/shared/precios-oferta.js';
import { montoGarantia } from '../shared/cuota.js';
import { montosDe } from '../shared/datos.js';
import { matrizDePagos } from '../shared/esquema.js';
import { cuotaJson, m2 } from '../shared/serializar.js';
import type { PlanPagosResponseDto, SimularPlanPagosDto } from './plan-pagos.dto.js';

/**
 * Vista previa del plan de pagos de una oferta (plan 15, RN-04): los mismos montos que tendría la orden de servicio (IGV, detracción y
 * retención) repartidos por el motor de las valorizaciones. Es informativa: lo que vale es el contrato que nace al confirmar.
 */
@Injectable()
export class PlanPagosHandler {
  constructor(private readonly sql: AlmacenSql) {}

  async simular(dto: SimularPlanPagosDto): Promise<PlanPagosResponseDto> {
    const afectoIgv = dto.afecto_igv ?? true;
    const base = preciosOferta(Number(dto.total), dto.incluye_igv ?? false, afectoIgv).sin;
    const monedaId = dto.moneda_id ?? 'PEN';
    const { monto, igv, total, trib } = await calcularMontosDocumento(this.sql, undefined, {
      clase: 'ORDEN_SERVICIO',
      monto: base,
      afectoIgv,
      idAnexo: dto.id_proveedor ?? null,
      monedaId,
      monedaSimbolo: dto.moneda_simbolo ?? (monedaId === 'PEN' ? 'S/' : null),
      fechaEmision: dto.fecha ?? hoyLima(),
    });
    if (total <= 0) throw new BadRequestException('El total de la oferta debe ser mayor a 0');

    const doc = montosDe({
      total,
      renta_4ta: 0,
      detraccion_porcentaje: trib.detraccion_porcentaje,
      detraccion_soles: trib.detraccion_monto ?? 0,
      retencion_igv: trib.retencion_monto ?? 0,
    });
    const condiciones = {
      adelantoPct: Number(dto.adelanto_porcentaje),
      garantiaPct: Number(dto.garantia_porcentaje),
      numeroValorizaciones: dto.numero_valorizaciones,
    };
    return {
      total_sin_igv: m2(monto),
      igv: m2(igv),
      total: m2(total),
      cuotas: matrizDePagos({ doc, condiciones, aprobadas: [], conAdelanto: condiciones.adelantoPct > 0 }).map(cuotaJson),
      devolucion_garantia: { monto: m2(montoGarantia(doc, condiciones)), meses: dto.meses_garantia },
    };
  }
}
