import { BadRequestException, ConflictException } from '@nestjs/common';
import type { Modalidad } from './paquetes.js';

/**
 * Estado de un paquete y reglas de propuesta y confirmación (plan 13, §9.3 y RN-14 a RN-16). Puro: el estado no se guarda.
 */

export const ESTADOS_PAQUETE = ['NO_COTIZA', 'SIN_COTIZAR', 'COTIZANDO', 'DESACTUALIZADO', 'POR_CONFIRMAR', 'PARCIAL', 'ADJUDICADO'] as const;

export type EstadoPaquete = (typeof ESTADOS_PAQUETE)[number];

export interface ItemEstado {
  cantidad: number;
  /** Tiene una orden de compra o de servicio registrada. */
  cubierto: boolean;
}

export interface CotizacionEstado {
  id: number;
  desactualizada: boolean;
}

export interface PaqueteEstado {
  modalidad: Modalidad;
  items: readonly ItemEstado[];
  cotizaciones: readonly CotizacionEstado[];
  idPropuesta: number | null;
}

const conCantidad = <T extends ItemEstado>(items: readonly T[]): T[] => items.filter((i) => i.cantidad > 0);

/** Precedencia: no cotiza > adjudicado > desactualizado > por confirmar > parcial > cotizando > sin cotizar. */
export function estadoPaquete(p: PaqueteEstado): EstadoPaquete {
  if (p.modalidad !== 'COTIZA') return 'NO_COTIZA';
  const items = conCantidad(p.items);
  const cubiertos = items.filter((i) => i.cubierto).length;
  if (items.length > 0 && cubiertos === items.length) return 'ADJUDICADO';
  if (p.cotizaciones.some((c) => c.desactualizada)) return 'DESACTUALIZADO';
  if (p.idPropuesta !== null) return 'POR_CONFIRMAR';
  if (cubiertos > 0) return 'PARCIAL';
  return p.cotizaciones.length > 0 ? 'COTIZANDO' : 'SIN_COTIZAR';
}

/** Procura solo escribe con el presupuesto aprobado (RN-02, D-2). */
export function exigirPresupuestoAprobado(estadoPpto: string): void {
  if (estadoPpto === 'APROBADO') return;
  throw new ConflictException({
    codigo: 'PRESUPUESTO_NO_APROBADO',
    message: `El presupuesto está ${estadoPpto}: Procura solo trabaja con el presupuesto APROBADO`,
  });
}

export interface PaqueteParaDecidir {
  estadoPpto: string;
  nombre: string;
  modalidad: Modalidad;
  items: readonly ItemEstado[];
  idPropuesta: number | null;
}

/** La cotización elegida; `undefined` si no es de este paquete. */
type Elegida = CotizacionEstado | undefined;

function validarEleccion(p: PaqueteParaDecidir, cotizacion: Elegida): void {
  exigirPresupuestoAprobado(p.estadoPpto);
  if (p.modalidad !== 'COTIZA') {
    throw new ConflictException({ codigo: 'PAQUETE_NO_COTIZA', message: `El paquete «${p.nombre}» no se cotiza (${p.modalidad})` });
  }
  if (!cotizacion) throw new BadRequestException(`La cotización no pertenece al paquete «${p.nombre}»`);
  const items = conCantidad(p.items);
  if (items.length === 0) throw new ConflictException({ codigo: 'PAQUETE_VACIO', message: `El paquete «${p.nombre}» no tiene ítems con cantidad` });
  if (items.every((i) => i.cubierto)) {
    throw new ConflictException({
      codigo: 'PAQUETE_ADJUDICADO',
      message: `El paquete «${p.nombre}» ya tiene sus órdenes registradas: anúlelas antes de cambiar de proveedor`,
    });
  }
  if (cotizacion.desactualizada) {
    throw new ConflictException({
      codigo: 'COTIZACION_DESACTUALIZADA',
      message: `La cotización ya no corresponde a los ítems de «${p.nombre}»: escriba el total actualizado del proveedor`,
    });
  }
}

/** Procura propone (o cambia) el ganador del paquete. */
export function validarPropuesta(p: PaqueteParaDecidir, cotizacion: Elegida): void {
  validarEleccion(p, cotizacion);
}

function exigirPropuesta(p: PaqueteParaDecidir): number {
  if (p.idPropuesta !== null) return p.idPropuesta;
  throw new ConflictException({ codigo: 'SIN_PROPUESTA', message: `El paquete «${p.nombre}» no tiene una propuesta pendiente` });
}

/** El jefe de procura confirma la propuesta vigente. */
export function validarConfirmacion(p: PaqueteParaDecidir, cotizacion: Elegida): void {
  exigirPresupuestoAprobado(p.estadoPpto);
  const propuesta = exigirPropuesta(p);
  if (cotizacion && cotizacion.id !== propuesta) {
    throw new ConflictException({ codigo: 'PROPUESTA_CAMBIADA', message: `La propuesta de «${p.nombre}» cambió: revísela de nuevo` });
  }
  validarEleccion(p, cotizacion);
}

/** Retirar (procura) u observar (jefe) exigen una propuesta pendiente. */
export function validarRetiro(p: PaqueteParaDecidir): void {
  exigirPresupuestoAprobado(p.estadoPpto);
  exigirPropuesta(p);
}

/** Observar además exige el motivo; devuelve el motivo sin espacios sobrantes. */
export function validarObservacion(p: PaqueteParaDecidir, motivo: string | null | undefined): string {
  validarRetiro(p);
  const texto = (motivo ?? '').trim();
  if (!texto) throw new ConflictException({ codigo: 'MOTIVO_REQUERIDO', message: 'Observar una propuesta exige el motivo' });
  return texto;
}
