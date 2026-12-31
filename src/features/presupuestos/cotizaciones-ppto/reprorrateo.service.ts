import { BadRequestException, Injectable } from '@nestjs/common';
import { AlmacenSql, B, I, T, sqlTag, type Tx } from '../../almacen/shared/almacen-sql.js';
import { csv } from '../../almacen/shared/oc-saldos.js';
import { estaDesactualizada, perdioLineas } from '../procura/shared/alcance.js';
import { sigueSiendoGanadora, type ItemFase } from './adjudicacion.js';
import { compromisosDeItems, itemsCubiertos, itemsDePaquete, type ItemDeFase, type PresupuestoBloqueado } from './contexto-ppto.js';
import { prorratearTotal, type LineaProrrateada } from './prorrateo.js';
import { compararLineas, type CotizacionOmitida, type ResultadoReprorrateo } from './reprorrateo.js';

/** Los ítems de un paquete y, de ellos, los que todavía se pueden cotizar (sin orden registrada). */
export interface ItemsDelPaquete {
  todos: ItemDeFase[];
  cubiertos: Set<number>;
  /** Cotizables, tal como los ve la validación. */
  items: Map<number, ItemFase>;
}

/**
 * Reparte (y vuelve a repartir) el total de una cotización de paquete entre sus ítems según el costo Meta de cada uno (plan 09, plan 11,
 * plan 13). Lo usan el registro de cotizaciones (`CotizacionPptoHandler`) y lo que cambia el precio Meta de los ítems
 * (`presupuesto-meta/` y `detalle-items`). Un ítem con orden registrada ya no se cotiza: el reparto es sobre los demás.
 * Todo corre dentro de la transacción del llamador, con el presupuesto bloqueado.
 */
@Injectable()
export class ReprorrateoService {
  constructor(private readonly sql: AlmacenSql) {}

  async itemsParaCotizar(tx: Tx, ppto: PresupuestoBloqueado, idPaquete: number): Promise<ItemsDelPaquete> {
    const todos = await itemsDePaquete(this.sql, ppto.codigo, idPaquete, tx);
    const cubiertos = await itemsCubiertos(this.sql, ppto.codigo, todos, tx);
    const items = new Map<number, ItemFase>(
      todos.filter((i) => !cubiertos.has(i.id)).map((i) => [i.id, { id: i.id, cantidad: Number(i.cantidad), cubierto: false, etiqueta: i.codigo }]),
    );
    return { todos, cubiertos, items };
  }

  /** Reparte el total entre los ítems cotizables del paquete según su costo Meta y devuelve las líneas que se guardan. */
  async prorratear(tx: Tx, ppto: PresupuestoBloqueado, idPaquete: number, total: string): Promise<ItemsDelPaquete & { lineas: LineaProrrateada[] }> {
    const paquete = await this.itemsParaCotizar(tx, ppto, idPaquete);
    const lineas = prorratearTotal(
      Number(total),
      paquete.todos.filter((i) => paquete.items.has(i.id)).map((i) => ({ id: i.id, cantidad: Number(i.cantidad), costoTotal: Number(i.costo_total) })),
    );
    return { ...paquete, lineas };
  }

  /**
   * Órdenes registradas que se sostienen en esta cotización: ítems que ella gana y ya están pedidos. Una cotización así es evidencia
   * de esa compra: no se edita, no se elimina y tampoco se vuelve a repartir.
   */
  async ordenesQueSostiene(tx: Tx, ppto: PresupuestoBloqueado, idCotizacion: number): Promise<{ cubiertos: number; documentos: string[] }> {
    const q = sqlTag(this.sql);
    const ganados = await q.rows<{ id: number; cantidad: string }>({ id: I, cantidad: T }, tx)`
      SELECT i.id, COALESCE(i."Cantidad", 0)::text AS cantidad
        FROM "ppto_DetalleItems" i JOIN ppto_cotizacion_detalle d ON d.id = i.id_ppto_cot_detalle_ganadora
       WHERE d.id_cotizacion = ${idCotizacion}::int`;
    const cubiertos = await itemsCubiertos(this.sql, ppto.codigo, ganados, tx);
    if (cubiertos.size === 0) return { cubiertos: 0, documentos: [] };
    const compromisos = await compromisosDeItems(this.sql, [...cubiertos], tx);
    const documentos = [...new Set([...compromisos.values()].map((c) => c.numero_documento).filter((n): n is string => !!n))];
    return { cubiertos: cubiertos.size, documentos };
  }

  async insertarLinea(tx: Tx, idCotizacion: number, l: LineaProrrateada): Promise<number> {
    const q = sqlTag(this.sql);
    const [fila] = await q.rows<{ id: number }>({ id: I }, tx)`
      INSERT INTO ppto_cotizacion_detalle (id_cotizacion, id_ppto_item, cotiza, cantidad, precio_unitario)
      VALUES (${idCotizacion}::int, ${l.id_ppto_item}::int, ${l.cotiza}::boolean, ${l.cantidad}::numeric, ${l.precio_unitario}::numeric)
      RETURNING id`;
    return fila.id;
  }

  /**
   * Deja las líneas de la cotización como las calculó el prorrateo **sin perder el ganador** de las que siguen: actualiza las que
   * ya estaban, agrega las nuevas y quita las que faltan (liberando su ítem). El ganador de una línea que dejó de ofrecer la
   * cantidad completa se suelta.
   */
  async reemplazarLineas(tx: Tx, idCotizacion: number, lineas: LineaProrrateada[], items: Map<number, ItemFase>): Promise<void> {
    const q = sqlTag(this.sql);
    const existentes = await q.rows<{ id: number; id_ppto_item: number }>({ id: I, id_ppto_item: I }, tx)`
      SELECT id, id_ppto_item FROM ppto_cotizacion_detalle WHERE id_cotizacion = ${idCotizacion}::int`;
    const idLineaDeItem = new Map(existentes.map((e) => [e.id_ppto_item, e.id]));
    const nuevosItems = new Set(lineas.map((l) => l.id_ppto_item));

    // Las líneas que ya no vienen se quitan y sus ítems quedan sin ganador.
    const sobran = existentes.filter((e) => !nuevosItems.has(e.id_ppto_item)).map((e) => e.id);
    if (sobran.length > 0) {
      await this.soltarGanadorDeLineas(tx, sobran);
      await q.run(tx)`DELETE FROM ppto_cotizacion_detalle WHERE id = ANY(string_to_array(${csv(sobran)}::text, ',')::int[])`;
    }

    for (const l of lineas) {
      const idExistente = idLineaDeItem.get(l.id_ppto_item);
      if (idExistente === undefined) {
        await this.insertarLinea(tx, idCotizacion, l);
        continue;
      }
      await q.run(tx)`
        UPDATE ppto_cotizacion_detalle
           SET cotiza = ${l.cotiza}::boolean, cantidad = ${l.cantidad}::numeric, precio_unitario = ${l.precio_unitario}::numeric
         WHERE id = ${idExistente}::int`;

      // ¿Seguía ganando este ítem? Si ya no ofrece la cantidad completa, lo pierde.
      const item = items.get(l.id_ppto_item);
      if (item && !sigueSiendoGanadora({ cotiza: l.cotiza, cantidad: Number(l.cantidad) }, item.cantidad)) {
        await q.run(tx)`
          UPDATE "ppto_DetalleItems"
             SET id_ppto_cot_detalle_ganadora = NULL, adjudicado_por = NULL, fecha_adjudicacion = NULL, comentario_adjudicacion = NULL
           WHERE id = ${l.id_ppto_item}::int AND id_ppto_cot_detalle_ganadora = ${idExistente}::int`;
      }
    }
  }

  /** Quita el ganador (y su trazabilidad) de los ítems cuyo ganador es alguna de estas líneas de cotización. */
  async soltarGanadorDeLineas(tx: Tx, idsLinea: number[]): Promise<void> {
    if (idsLinea.length === 0) return;
    const q = sqlTag(this.sql);
    await q.run(tx)`
      UPDATE "ppto_DetalleItems"
         SET id_ppto_cot_detalle_ganadora = NULL, adjudicado_por = NULL, fecha_adjudicacion = NULL, comentario_adjudicacion = NULL
       WHERE id_ppto_cot_detalle_ganadora = ANY(string_to_array(${csv(idsLinea)}::text, ',')::int[])`;
  }

  /**
   * Vuelve a repartir las cotizaciones de un paquete (plan 11, D-5; plan 13, D-6) cuando cambió el precio Meta de sus ítems. El total
   * que dio cada proveedor no cambia; solo cómo se reparte, a los pesos Meta de ahora. Se omite:
   *  - la que sostiene una orden registrada (`ORDEN_REGISTRADA`);
   *  - la que ya no corresponde a los ítems del paquete (`ALCANCE_CAMBIADO`): procura escribe el total nuevo del proveedor;
   *  - si no hay base para repartir (`SIN_BASE_PARA_REPARTIR`), **sin bloquear** a quien guardó.
   * No valida el estado del presupuesto: lo hace quien llama (solo se edita Base o Meta en `ESTADOS_EDITABLES`).
   */
  async reprorratearPaquete(tx: Tx, ppto: PresupuestoBloqueado, idPaquete: number): Promise<ResultadoReprorrateo> {
    const q = sqlTag(this.sql);
    const cotizaciones = await q.rows<{ id: number; numero: string; total_global: string }>({ id: I, numero: T, total_global: T }, tx)`
      SELECT id, numero::text AS numero, total_global::text AS total_global
        FROM ppto_cotizacion
       WHERE id_paquete = ${idPaquete}::int AND prorrateada AND total_global IS NOT NULL
       ORDER BY id`;

    let actualizadas = 0;
    const omitidas: CotizacionOmitida[] = [];
    const omitir = (c: { id: number; numero: string }, motivo: CotizacionOmitida['motivo']) => omitidas.push({ id_cotizacion: c.id, numero: c.numero, motivo });
    for (const c of cotizaciones) {
      if ((await this.ordenesQueSostiene(tx, ppto, c.id)).cubiertos > 0) {
        omitir(c, 'ORDEN_REGISTRADA');
        continue;
      }
      const { todos, cubiertos } = await this.itemsParaCotizar(tx, ppto, idPaquete);
      const todas = (
        await q.rows<{ id_ppto_item: number; cotiza: boolean; cantidad: string; precio_unitario: string }>(
          { id_ppto_item: I, cotiza: B, cantidad: T, precio_unitario: T },
          tx,
        )`
          SELECT id_ppto_item, cotiza, cantidad::text AS cantidad, precio_unitario::text AS precio_unitario
            FROM ppto_cotizacion_detalle WHERE id_cotizacion = ${c.id}::int`
      ).map((g) => ({ id_ppto_item: g.id_ppto_item, cotiza: g.cotiza, cantidad: Number(g.cantidad), precio_unitario: Number(g.precio_unitario) }));
      const guardadas = todas.filter((g) => !cubiertos.has(g.id_ppto_item));
      const vigentes = todos.filter((i) => !cubiertos.has(i.id)).map((i) => ({ id: i.id, cantidad: Number(i.cantidad) }));
      const perdio = perdioLineas(Number(c.total_global), todas.map((g) => ({ cantidad: g.cantidad, precioUnitario: g.precio_unitario })));
      if (perdio || estaDesactualizada(vigentes, guardadas)) {
        omitir(c, 'ALCANCE_CAMBIADO');
        continue;
      }

      let prorrateo: Awaited<ReturnType<ReprorrateoService['prorratear']>>;
      try {
        prorrateo = await this.prorratear(tx, ppto, idPaquete, c.total_global);
      } catch (e) {
        // `prorratearTotal` lanza 400 si no hay nada que repartir; es una regla de JS (no un error de SQL), así que la transacción sigue sana.
        if (!(e instanceof BadRequestException)) throw e;
        omitir(c, 'SIN_BASE_PARA_REPARTIR');
        continue;
      }
      if (!compararLineas(guardadas, prorrateo.lineas).cambio) continue;
      await this.reemplazarLineas(tx, c.id, prorrateo.lineas, prorrateo.items);
      actualizadas += 1;
    }
    return { actualizadas, omitidas };
  }

  /** Lo mismo para todos los paquetes que tienen ítems en la subfase que se acaba de guardar. */
  async reprorratearPaquetesDeSubfase(tx: Tx, ppto: PresupuestoBloqueado, idSubfase: number): Promise<ResultadoReprorrateo> {
    const q = sqlTag(this.sql);
    const paquetes = await q.rows<{ id: number }>({ id: I }, tx)`
      SELECT DISTINCT id_paquete AS id FROM "ppto_DetalleItems"
       WHERE id_detalle_categoria = ${idSubfase}::int AND id_paquete IS NOT NULL ORDER BY 1`;
    return this.reprorratearPaquetes(tx, ppto, paquetes.map((p) => p.id));
  }

  /** Lo mismo para una lista de paquetes (la hoja del presupuesto cambia varias subfases a la vez y un paquete puede cruzarlas, plan 22). */
  async reprorratearPaquetes(tx: Tx, ppto: PresupuestoBloqueado, idsPaquete: readonly number[]): Promise<ResultadoReprorrateo> {
    const total: ResultadoReprorrateo = { actualizadas: 0, omitidas: [] };
    for (const id of idsPaquete) {
      const r = await this.reprorratearPaquete(tx, ppto, id);
      total.actualizadas += r.actualizadas;
      total.omitidas.push(...r.omitidas);
    }
    return total;
  }
}
