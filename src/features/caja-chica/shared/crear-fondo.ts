import { BadRequestException, ConflictException } from '@nestjs/common';
import { AlmacenSql, I, T, sqlTag, type Tx } from '../../almacen/shared/almacen-sql.js';
import { hoyLima } from '../caja-chica.reglas.js';

export interface EntradaCrearFondo {
  idTrabajador: number;
  monto: number;
  fecha: string;
  empresa?: string;
  idEmpresa?: number | null;
  registradoPor: string;
}

/**
 * Constituye un fondo de caja chica dentro de `tx` (valida trabajador activo, fecha no futura y ausencia de otro fondo
 * CAJA_CHICA abierto). Lo usan el alta directa en Caja chica y el registro directo de un documento de origen `CAJA_CHICA`.
 */
export async function insertarFondoCajaChica(sql: AlmacenSql, tx: Tx, d: EntradaCrearFondo): Promise<number> {
  const q = sqlTag(sql);
  const [u] = await q.rows<{ id: number; nombre: string }>({ id: I, nombre: T }, tx)`
    SELECT a.id, a."Anexo"::text AS nombre FROM anexos a WHERE a.id = ${d.idTrabajador}::int AND a."tipoAnexo"::text = 'Trabajador' AND a.estado`;
  if (!u) throw new BadRequestException('El responsable no es un trabajador activo');
  if (d.fecha > hoyLima()) throw new BadRequestException('La fecha de entrega no puede ser futura');
  const [abierto] = await q.rows<{ id: number }>({ id: I }, tx)`
    SELECT id FROM caja_fondo WHERE id_trabajador = ${d.idTrabajador}::int AND estado::text = 'ABIERTO' AND tipo::text = 'CAJA_CHICA'`;
  if (abierto) throw new ConflictException(`${u.nombre} ya tiene un fondo abierto. Ciérrelo antes de constituir otro.`);

  const idEmpresa = d.idEmpresa ?? 0;
  let empresa = d.empresa?.trim() || '';
  if (idEmpresa > 0 && !empresa) {
    const [e] = await q.rows<{ nombre: string }>({ nombre: T }, tx)`
      SELECT razon_social::text AS nombre FROM empresas WHERE id_empresa = ${idEmpresa}::int AND razon_social IS NOT NULL`;
    empresa = e?.nombre ?? '';
  }
  if (!empresa) empresa = 'RAD 415';

  const [fila] = await q.rows<{ id: number }>({ id: I }, tx)`
    INSERT INTO caja_fondo (id_trabajador, empresa, id_empresa, monto_entregado, fecha, registrado_por)
    VALUES (${d.idTrabajador}::int, ${empresa}::text,
            (SELECT id_empresa FROM empresas
              WHERE id_empresa = ${idEmpresa}::int OR (${idEmpresa}::int = 0 AND UPPER(TRIM(razon_social)) = UPPER(${empresa}::text))
              ORDER BY id_empresa LIMIT 1),
            ${String(d.monto)}::numeric, ${d.fecha}::date, ${d.registradoPor}::text)
    RETURNING id`;
  return fila.id;
}
