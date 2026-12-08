/**
 * Qué condiciones toma el contrato de una orden de servicio (plan 15, RN-05). **Puro.** Campo por campo manda la cotización ganadora y, donde
 * no dice nada, el tipo de servicio: el de la **categoría del paquete** si la orden tiene paquete, o el de la línea de mayor monto si no lo
 * tiene; sin fila para esa categoría, las generales. Es la misma elección con la que se prellena la cotización (`condiciones-sugeridas.ts`).
 */

/** Condiciones escritas en la cotización ganadora; `null` = no dice nada. */
export interface CondicionesCotizacion {
  adelantoPorcentaje: number | null;
  garantiaPorcentaje: number | null;
  numeroValorizaciones: number | null;
  mesesGarantia: number | null;
}

/** Una fila de `condicion_servicio`. */
export interface CondicionTipoServicio {
  adelantoPorcentaje: number;
  garantiaPorcentaje: number;
  numeroValorizaciones: number;
  mesesGarantia: number;
  descuentoFueraLima: number;
  condicionesGenerales: string | null;
  condicionesComerciales: string | null;
}

export interface OrigenesCondiciones {
  tienePaquete: boolean;
  /** La fila de la categoría del paquete. */
  porPaquete: CondicionTipoServicio | null;
  /** La fila de la categoría de la línea de mayor monto: solo cuenta en órdenes sin paquete. */
  porLinea: CondicionTipoServicio | null;
  generales: CondicionTipoServicio | null;
}

/** Lo que se usa si no hay ninguna fila configurada. */
export const CONDICIONES_SIN_CONFIGURAR: CondicionTipoServicio = {
  adelantoPorcentaje: 15,
  garantiaPorcentaje: 10,
  numeroValorizaciones: 3,
  mesesGarantia: 3,
  descuentoFueraLima: 0,
  condicionesGenerales: null,
  condicionesComerciales: null,
};

export function resolverCondiciones(cotizacion: CondicionesCotizacion | null, o: OrigenesCondiciones): CondicionTipoServicio {
  const tipo = (o.tienePaquete ? o.porPaquete : o.porLinea) ?? o.generales ?? CONDICIONES_SIN_CONFIGURAR;
  return {
    ...tipo,
    adelantoPorcentaje: cotizacion?.adelantoPorcentaje ?? tipo.adelantoPorcentaje,
    garantiaPorcentaje: cotizacion?.garantiaPorcentaje ?? tipo.garantiaPorcentaje,
    numeroValorizaciones: cotizacion?.numeroValorizaciones ?? tipo.numeroValorizaciones,
    mesesGarantia: cotizacion?.mesesGarantia ?? tipo.mesesGarantia,
  };
}
