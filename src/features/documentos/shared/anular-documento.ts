import { AlmacenSql, I, sqlTag, type Tx } from '../../almacen/shared/almacen-sql.js';
import { anularContratoDeDocumento } from '../../valorizaciones/shared/guardas.js';

/**
 * Anular un documento de origen: lo usan «Anular documento» (Compromisos de pago) y la reversión de una adjudicación de Procura
 * (plan 16, RN-14: las dos con las mismas guardas). Las de valorizaciones están en `valorizaciones/shared/guardas.ts`.
 */

/** Pagos y almacén que impiden anular, redactados para seguir al nombre del documento («… tiene pagos…»); vacío = nada lo impide. */
export async function impedimentosDePagoYAlmacen(sql: AlmacenSql, tx: Tx | undefined, id: number): Promise<string[]> {
  const q = sqlTag(sql);
  const [dep] = await q.rows<{ pagos: number; prog: number; recep: number }>({ pagos: I, prog: I, recep: I }, tx)`
    SELECT (SELECT count(*)::int FROM pago WHERE id_documento_origen = ${id}::int AND estado = 'REGISTRADO') AS pagos,
           (SELECT count(*)::int FROM pago_programado WHERE id_documento_origen = ${id}::int AND estado = 'PROGRAMADO') AS prog,
           (SELECT count(*)::int FROM almacen_documento WHERE id_orden_compra = ${id}::int AND estado = 'REGISTRADO') AS recep`;
  const impedimentos: string[] = [];
  if (dep.pagos > 0) impedimentos.push('tiene pagos registrados; anúlelos primero');
  if (dep.prog > 0) impedimentos.push('tiene pagos programados; cancélelos primero');
  if (dep.recep > 0) impedimentos.push('tiene recepciones de almacén vigentes; anúlelas primero');
  return impedimentos;
}

/** Deja el documento `ANULADO`, con el motivo en sus comentarios, y su contrato de valorización con él. Las guardas van antes. */
export async function marcarDocumentoAnulado(sql: AlmacenSql, tx: Tx, id: number, motivo: string): Promise<void> {
  await sqlTag(sql).run(tx)`
    UPDATE "documentosOrigen" SET estado = 'ANULADO',
           comentarios = CASE WHEN ${motivo !== ''}::boolean
                              THEN COALESCE(comentarios || E'\n', '') || 'ANULADO: ' || ${motivo}::text
                              ELSE comentarios END
     WHERE id = ${id}::int`;
  await anularContratoDeDocumento(sql, tx, id);
}
