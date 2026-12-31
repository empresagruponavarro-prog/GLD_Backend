import { ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { DB, type Database } from '../../../prisma/prisma.module.js';
import { toDecimalString, toVarchar } from '../../../platform/db/varchar-helpers.js';
import { AlmacenSql } from '../../almacen/shared/almacen-sql.js';
import { ESTADOS_EDITABLES, type EstadoPpto } from '../aprobacion/estados.js';
import { bloquearPresupuestoPorCodigo } from '../cotizaciones-ppto/contexto-ppto.js';
import type { ResultadoReprorrateo } from '../cotizaciones-ppto/reprorrateo.js';
import { ReprorrateoService } from '../cotizaciones-ppto/reprorrateo.service.js';
import { resumenCotizacionDeItems } from '../cotizaciones-ppto/resumen-items.js';
import { sumarImportes } from '../shared/costos-meta.js';
import { recalcularMeta } from '../shared/recalcular-meta.js';
import { asignarItemsNuevos } from '../procura/generar-paquetes.js';
import {
  calcularTotalesItem,
  mapearItemsConCatalogo,
  redondear2,
  sumarTotales,
  validarReferenciasCatalogo,
} from '../plantillas-items/plantillas-items.handler.js';
import type { PartidaItemsResponseDto } from '../plantillas-items/plantillas-items.dto.js';
import { tipoSugerido } from '../shared/metrado.js';
import { textosDeItem } from '../shared/textos-item.js';
import { cantidadDeMetrado, guardarMetrado, itemsConMetrado, leerMetrado, quitarMetrado } from './metrado-item.js';
import type { MetradoItemResponseDto, SyncPptoItemsDto } from './metrado.dto.js';

/**
 * \u00cdtems (productos/servicios del cat\u00e1logo) de una partida del presupuesto real
 * (`ppto_DetalleFasesCate`). Es el equivalente de los \u00edtems de plantilla: el costo directo de la
 * partida es la suma de los costos totales de sus \u00edtems y el de la fase, la suma de sus partidas.
 *
 * En `PartidaItemsResponseDto`, `id_plantilla_categoria` lleva el id de la partida del presupuesto.
 */
@Injectable()
export class PptoDetalleItemsHandler {
  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly sql: AlmacenSql,
    private readonly reprorrateo: ReprorrateoService,
  ) {}

  async list(idPartida: number): Promise<PartidaItemsResponseDto> {
    const partida = await this.db.orm.public.ppto_DetalleFasesCate.first({ id: idPartida });
    if (!partida) throw new NotFoundException(`Partida ${idPartida} del presupuesto no encontrada`);

    const items = await this.db.orm.public.ppto_DetalleItems
      .where((i: any) => i.id_detalle_categoria.eq(idPartida))
      .orderBy((i: any) => i.Orden.asc())
      .all();

    const resultado = await mapearItemsConCatalogo(this.db, items, 'id_detalle_categoria');
    const [conMetrado] = await Promise.all([
      itemsConMetrado(
        this.sql,
        resultado.map((i) => i.id),
      ),
      this.agregarCotizaciones(resultado),
    ]);
    for (const item of resultado) item.tiene_metrado = conMetrado.has(item.id);
    return {
      id_plantilla_categoria: idPartida,
      items: resultado,
      ...sumarTotales(resultado),
      // Plan 11: total Meta de la partida (los ítems sin precio Meta propio ya traen su total Base).
      costoTotalMeta: sumarImportes(resultado.map((i) => i.CostoTotalMeta ?? 0)),
    };
  }

  /**
   * Sincroniza el lote completo de \u00edtems de la partida en una transacci\u00f3n: actualiza los que traen
   * `id`, crea los nuevos y elimina los que ya no vienen. Recalcula totales en el servidor y deja
   * `CostoDirecto` de la partida (y de su fase) al d\u00eda.
   *
   * Plan 09 (D-12): un presupuesto aprobado, entregado, liquidado o anulado no admite cambios de ítems (409): se hacen con una
   * nueva versión o un adicional. Los ítems que conservan su `id` conservan sus cotizaciones y su ganador (D-14); si cambia el
   * producto, la cotización era por otro y el ítem pierde su ganador.
   *
   * Plan 21 (RN-10): la cantidad de un ítem con hoja de metrados es siempre el total de su hoja; la que mande el cliente se ignora.
   * `metrado` ausente no toca la hoja, `null` la quita (y vale la cantidad enviada) y una hoja la reemplaza completa.
   */
  async sync(idPartida: number, dto: SyncPptoItemsDto, usuario = 'SISTEMA'): Promise<PartidaItemsResponseDto> {
    const partida = await this.db.orm.public.ppto_DetalleFasesCate.first({ id: idPartida });
    if (!partida) throw new NotFoundException(`Partida ${idPartida} del presupuesto no encontrada`);

    const entrada = dto.items ?? [];
    await validarReferenciasCatalogo(
      this.db,
      entrada.map((i) => i.id_producto),
      entrada.map((i) => i.id_unidad_medida),
    );

    const { reprorrateo } = await this.db.transaction(async (tx): Promise<{ reprorrateo?: ResultadoReprorrateo }> => {
      const orm = tx.orm.public;
      const ppto = partida.IdPresupuesto ? await bloquearPresupuestoPorCodigo(this.sql, tx, String(partida.IdPresupuesto)) : null;
      if (ppto && !ESTADOS_EDITABLES.includes(ppto.estado as EstadoPpto)) {
        throw new ConflictException(
          `El presupuesto ${ppto.codigo} está ${ppto.estado}: no se pueden cambiar sus ítems. Haga el cambio con una nueva versión o con un presupuesto adicional`,
        );
      }
      const actuales = await orm.ppto_DetalleItems.where((i: any) => i.id_detalle_categoria.eq(idPartida)).all();
      const productoPrevio = new Map(actuales.map((i: any) => [i.id as number, i.id_producto as number]));
      // Plan 11: precio Base y precio Meta propio de cada ítem antes de guardar, para saber si se movió algún precio Meta efectivo.
      const preciosPrevios = new Map(actuales.map((i: any) => [i.id as number, { base: Number(i.CostoUnitario) || 0, metaPropio: i.CostoUnitarioMeta != null }]));
      const idsActuales = new Set(actuales.map((i: any) => i.id as number));
      const cantidadPrevia = new Map(actuales.map((i: any) => [i.id as number, Number(i.Cantidad) || 0]));
      const conHoja = await itemsConMetrado(this.sql, [...idsActuales], tx);
      const conservados = new Set<number>();
      let costo = 0;
      let cambioPrecioMeta = false;
      const nuevos: number[] = [];

      for (const [orden, it] of entrada.entries()) {
        const existente = it.id !== undefined && idsActuales.has(it.id) && !conservados.has(it.id) ? it.id : undefined;
        let cantidad = it.Cantidad;
        if (it.metrado) cantidad = cantidadDeMetrado(it.metrado);
        else if (it.metrado === undefined && existente !== undefined && conHoja.has(existente)) cantidad = cantidadPrevia.get(existente) ?? 0;
        const { CostoTotal, VentaTotal } = calcularTotalesItem(cantidad, it.CostoUnitario, it.PrecioVenta);
        costo += CostoTotal;
        const datos = {
          id_producto: it.id_producto,
          id_unidad_medida: it.id_unidad_medida,
          Item: it.Item?.trim() ? toVarchar<20>(it.Item.trim()) : null,
          Cantidad: toDecimalString(redondear2(cantidad)),
          CostoUnitario: toDecimalString(redondear2(it.CostoUnitario)),
          PrecioVenta: toDecimalString(redondear2(it.PrecioVenta)),
          CostoTotal: toDecimalString(CostoTotal),
          VentaTotal: toDecimalString(VentaTotal),
          Orden: orden,
          ...textosDeItem(it),
        };

        if (it.id_categoria) {
          await orm.producto.where({ id: it.id_producto }).update({ id_categoria: it.id_categoria } as any);
        }

        let idItem: number;
        if (existente !== undefined) {
          idItem = existente;
          const cambiaProducto = productoPrevio.get(existente) !== it.id_producto;
          const previo = preciosPrevios.get(existente);
          // Un ítem sin precio Meta propio vale su Base: si el Base cambió, su precio Meta efectivo se movió.
          if (previo && !previo.metaPropio && previo.base !== redondear2(it.CostoUnitario)) cambioPrecioMeta = true;
          await orm.ppto_DetalleItems.where({ id: existente }).update((cambiaProducto ? { ...datos, ...SIN_GANADOR } : datos) as any);
          conservados.add(existente);
        } else {
          const creado = await orm.ppto_DetalleItems.create({
            id_detalle_categoria: idPartida,
            IdPresupuesto: partida.IdPresupuesto,
            ...datos,
          } as any);
          idItem = creado.id as number;
          nuevos.push(idItem);
        }
        if (it.metrado) await guardarMetrado(this.sql, tx, idItem, it.metrado, usuario);
        else if (it.metrado === null && conHoja.has(idItem)) await quitarMetrado(this.sql, tx, idItem);
      }

      // Plan 13 (D-16): en una versión con paquetes, el ítem nuevo entra al de su categoría.
      if (partida.IdPresupuesto) await asignarItemsNuevos(this.sql, tx, String(partida.IdPresupuesto), nuevos);

      const aBorrar = [...idsActuales].filter((id) => !conservados.has(id));
      if (aBorrar.length) {
        await orm.ppto_DetalleItems.where((i: any) => i.id.in(aBorrar)).deleteAndCount();
      }

      await orm.ppto_DetalleFasesCate.where({ id: idPartida }).update({ CostoDirecto: toDecimalString(redondear2(costo)) });

      // El costo directo de la fase es la suma de sus partidas.
      if (partida.IdPresupuestoDetalle) {
        const cates = await orm.ppto_DetalleFasesCate
          .where((c: any) => c.IdPresupuestoDetalle.eq(toVarchar(partida.IdPresupuestoDetalle as string)))
          .all();
        const suma = cates.reduce((acc: number, c: any) => acc + (Number(c.CostoDirecto) || 0), 0);
        await orm.ppto_DetalleFases
          .where((f: any) => f.IdPresupuestoDetalle.eq(toVarchar(partida.IdPresupuestoDetalle as string)))
          .update({ CostoDirecto: toDecimalString(redondear2(suma)) });
      }

      // Plan 11: el Meta sigue al Base (los ítems sin precio Meta propio copian su total Base) y se rearma en subfase, fase y presupuesto.
      if (partida.IdPresupuesto) {
        await recalcularMeta(this.sql, tx, String(partida.IdPresupuesto), {
          // Si se quitaron todos los ítems de una subfase que los tenía, su Meta (la suma de ellos) vuelve al Base.
          reiniciarSubfaseSinItems: actuales.length > 0 && entrada.length === 0 ? idPartida : undefined,
        });
      }

      if (!ppto) return {};
      // Plan 11 (D-5) y plan 13 (D-6): si cambió el precio Meta efectivo de algún ítem (un ítem sin Meta propio cuyo precio Base
      // cambió), las cotizaciones de sus paquetes se vuelven a repartir. Si cambiaron las cantidades o los ítems quedan
      // desactualizadas y procura escribe el total nuevo. Nada de esto emite órdenes.
      return cambioPrecioMeta ? { reprorrateo: await this.reprorrateo.reprorratearPaquetesDeSubfase(tx, ppto, idPartida) } : {};
    });

    const respuesta = await this.list(idPartida);
    return { ...respuesta, ...(reprorrateo ? { reprorrateo } : {}) };
  }

  /** Hoja de metrados de un ítem de la partida (plan 21). `metrado: null` si se escribe la cantidad a mano. */
  async metrado(idPartida: number, idItem: number): Promise<MetradoItemResponseDto> {
    const item = await this.db.orm.public.ppto_DetalleItems.first({ id: idItem });
    if (!item || item.id_detalle_categoria !== idPartida) throw new NotFoundException(`Ítem ${idItem} no encontrado en la partida ${idPartida}`);
    const unidad = await this.db.orm.public.unidad_medida.first({ id: item.id_unidad_medida });
    return {
      id_item: idItem,
      tipo_sugerido: tipoSugerido(unidad?.simbolo, unidad?.codigo, unidad?.descripcion),
      metrado: await leerMetrado(this.sql, idItem),
    };
  }

  /** Agrega a cada ítem sus cotizaciones, el proveedor ganador y el FUR/orden que ya nació de él. */
  private async agregarCotizaciones(items: PartidaItemsResponseDto['items']): Promise<void> {
    const resumen = await resumenCotizacionDeItems(
      this.sql,
      items.map((i) => i.id),
    );
    for (const item of items) {
      const r = resumen.get(item.id);
      if (r) item.cotizacion = { cotizaciones: r.cotizaciones, adjudicado: r.adjudicado, compromiso: r.compromiso, cubierto: r.cubierto };
    }
  }
}

/** Ganador y trazabilidad de la adjudicación en blanco. */
const SIN_GANADOR = {
  id_ppto_cot_detalle_ganadora: null,
  adjudicado_por: null,
  fecha_adjudicacion: null,
  comentario_adjudicacion: null,
};
