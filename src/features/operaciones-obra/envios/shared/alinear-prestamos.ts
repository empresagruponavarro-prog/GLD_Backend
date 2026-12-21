import type { AlmacenSql, Tx } from '../../../almacen/shared/almacen-sql.js';
import { sqlTag } from '../../../almacen/shared/almacen-sql.js';
import { aDia, deDia } from '../../shared/control-avance/calendario.js';
import { cargarObra } from '../../shared/control-avance/carga-obra.js';
import { calcularObra } from '../../shared/control-avance/motor.js';
import { hoyLima } from '../../shared/obra-shared.js';

/** Fin vigente de la obra (fin programado + días reprogramados), o `null` si aún no tiene fin. Sin partidas, el motor no evalúa: se suma a mano. */
export async function finVigenteDeObra(orm: Parameters<typeof cargarObra>[0], idCentroCosto: number): Promise<string | null> {
  const carga = await cargarObra(orm, idCentroCosto);
  if (carga.entrada) return calcularObra(carga.entrada, hoyLima()).plazos.finVigente;
  if (!carga.fin) return null;
  return deDia(aDia(carga.fin) + carga.filas.reprog.reduce((a, r) => a + r.dias, 0));
}

/**
 * Plan 20 (RN-75): lo prestado desde un envío se debe devolver al **fin vigente** de la obra. Cuando una reprogramación lo mueve, los
 * préstamos abiertos de la obra siguen la nueva fecha (días autorizados y fecha prevista de retorno). Corre dentro de la misma
 * transacción que la reprogramación, así que lee la obra ya cambiada. Devuelve cuántos préstamos se movieron.
 */
export async function alinearPrestamosConFinVigente(sql: AlmacenSql, tx: Tx, idCentroCosto: number): Promise<number> {
  const fin = await finVigenteDeObra(tx.orm.public, idCentroCosto);
  if (!fin) return 0;
  const q = sqlTag(sql);
  return q.run(tx)`
    UPDATE almacen_prestamo
       SET fecha_prevista_retorno = ${fin}::date,
           dias_autorizados = GREATEST(1, (${fin}::date - fecha_prestamo))
     WHERE id_centro_costo = ${idCentroCosto}::int AND id_obra_envio IS NOT NULL AND estado::text IN ('ABIERTO', 'PARCIAL')
       AND fecha_prevista_retorno <> ${fin}::date`;
}
