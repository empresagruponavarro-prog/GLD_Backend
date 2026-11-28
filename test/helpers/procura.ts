import type { apiConSesion } from './sesion.js';

/** Lo único que el ayudante necesita del cliente `pg` de cada spec. */
interface ClienteSql {
  query(text: string, values?: unknown[]): Promise<{ rows: Array<Record<string, any>> }>;
}

/**
 * Plan 13 (RN-21): al aprobar, el presupuesto queda con sus paquetes y lo que se cotiza lo pide Procura. Las pruebas del recorrido
 * manual («Generar FURs» → FUR → orden) marcan todos los paquetes como «personal propio», que es como se piden esas compras.
 */
export async function pedirPorGenerarFurs(api: ReturnType<typeof apiConSesion>, db: ClienteSql, codigo: string): Promise<void> {
  const ppto = (await db.query(`select id from "ppto_Principal" where "IdPresupuesto" = $1`, [codigo])).rows[0];
  if (!ppto) throw new Error(`Presupuesto ${codigo} no existe`);
  const { body } = await api.get(`/presupuestos/${ppto.id}/paquetes`).expect(200);
  for (const p of body.paquetes) await api.patch(`/presupuestos/${ppto.id}/paquetes/${p.id}`).send({ modalidad: 'PERSONAL_PROPIO' }).expect(200);
}
