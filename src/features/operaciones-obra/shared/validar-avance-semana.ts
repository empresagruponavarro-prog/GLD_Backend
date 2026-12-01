import { BadRequestException, ConflictException } from '@nestjs/common';
import { aDia, deDia, semanaObra, type SemanaObra } from './control-avance/calendario.js';
import { cargarObra, type ObraCargada } from './control-avance/carga-obra.js';
import { SEMANAS_AVANCE } from './control-avance/control-avance.types.js';
import { estadoEfectivo } from './control-avance/motor.js';
import type { OrmObra } from './control-avance/orm.js';
import { exigirPresupuestoAprobado } from './presupuesto-aprobado.js';

/**
 * Reglas para registrar el avance de **una semana** (lo avanzado solo esa semana), comunes al avance por subpartida y al avance por paquete
 * (plan 15, RN-11): obra en ejecución con presupuesto aprobado, sin semanas futuras, de 0 a 100 y sin que la suma de las semanas pase de 100.
 */

export const TOPE_SUMA = 100.5; // RV-07: la suma de las semanas no debe pasar de 100 (0,5 de tolerancia por redondeo)

/** Las semanas de la grilla, con sus fechas y cuáles aún no llegan. */
export function semanasDelCalendario(cal: SemanaObra) {
  return Array.from({ length: SEMANAS_AVANCE }, (_v, i) => {
    const desde = cal.w1 + 7 * i;
    return { numero: i + 1, desde: deDia(desde), hasta: deDia(desde + 6), futura: i + 1 > cal.semanaEnCurso, en_curso: i + 1 === cal.semanaEnCurso };
  });
}

/** Falla si esa semana de la obra no admite avance; devuelve la obra cargada y su calendario. */
export async function exigirSemanaRegistrable(orm: OrmObra, idCentroCosto: number, semana: number, hoy: string): Promise<{ obra: ObraCargada; cal: SemanaObra; inicio: string }> {
  if (!Number.isInteger(semana) || semana < 1 || semana > SEMANAS_AVANCE) {
    throw new BadRequestException(`La semana debe estar entre 1 y ${SEMANAS_AVANCE}`);
  }
  const obra = await cargarObra(orm, idCentroCosto);
  if (!obra.inicio) throw new BadRequestException('Defina el inicio de la obra para registrar avance');
  if (!obra.estadoObra) throw new ConflictException('La obra no participa del control de avance: defina su estado primero');
  const hoyDia = aDia(hoy);
  if (estadoEfectivo(obra.estadoObra, aDia(obra.inicio), hoyDia) !== 'EN_EJECUCION') {
    throw new ConflictException('Solo se registra avance en obras en ejecución');
  }
  await exigirPresupuestoAprobado(orm, idCentroCosto, 'avanzar');
  const cal = semanaObra(aDia(obra.inicio), hoyDia);
  if (semana > cal.semanaEnCurso) {
    throw new BadRequestException(`La semana ${semana} aún no llega (la semana en curso es la ${cal.semanaEnCurso}): no se puede registrar avance futuro (RV-10)`);
  }
  return { obra, cal, inicio: obra.inicio };
}

/** Cómo se nombra en los mensajes lo que recibe avance. */
export interface NombreRegistro {
  /** «La subpartida» / «El paquete». */
  el: string;
  /** «de la subpartida» / «del paquete». */
  del: string;
  /** «repetida» / «repetido». */
  repetido: string;
}

export const SUBPARTIDA: NombreRegistro = { el: 'La subpartida', del: 'de la subpartida', repetido: 'repetida' };
export const PAQUETE: NombreRegistro = { el: 'El paquete', del: 'del paquete', repetido: 'repetido' };

export interface LineaDeAvance {
  id: number;
  /** Lo avanzado solo esa semana; `null` borra el dato. */
  avance: number | null | undefined;
}

/**
 * Valida cada línea contra la estructura de la obra y la suma acumulada. `otrasSemanas` es lo que cada una ya suma en las demás semanas.
 */
export function validarLineasDeAvance(lineas: readonly LineaDeAvance[], validos: ReadonlySet<number>, otrasSemanas: ReadonlyMap<number, number>, n: NombreRegistro): void {
  const vistos = new Set<number>();
  for (const l of lineas) {
    if (!validos.has(l.id)) throw new BadRequestException(`${n.el} ${l.id} no pertenece a esta obra`);
    if (vistos.has(l.id)) throw new BadRequestException(`${n.el} ${l.id} viene ${n.repetido}`);
    vistos.add(l.id);
    if (l.avance === null || l.avance === undefined) continue;
    if (typeof l.avance !== 'number' || !Number.isFinite(l.avance) || l.avance < 0 || l.avance > 100) {
      throw new BadRequestException(`El avance ${n.del} ${l.id} debe ser un número de 0 a 100 (lo de esa semana, sin %)`);
    }
    if (l.avance > 0 && l.avance < 1) {
      throw new BadRequestException(`El avance ${n.del} ${l.id} es menor a 1: escriba 50, no 0,5 ni 50% (RV-09)`);
    }
    const suma = (otrasSemanas.get(l.id) ?? 0) + l.avance;
    if (suma > TOPE_SUMA) {
      throw new BadRequestException(`${n.el} ${l.id} sumaría ${Math.round(suma * 10) / 10}%: el avance de todas las semanas no puede pasar de 100% (RV-07)`);
    }
  }
}
