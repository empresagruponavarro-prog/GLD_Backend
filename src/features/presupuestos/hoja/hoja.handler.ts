import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { DB, type Database } from '../../../prisma/prisma.module.js';
import { AlmacenSql, B, I, IN, T, TN, sqlTag, type Tx } from '../../almacen/shared/almacen-sql.js';
import { csv } from '../../almacen/shared/oc-saldos.js';
import { ESTADOS_EDITABLES, type EstadoPpto } from '../aprobacion/estados.js';
import { bloquearPresupuestoPorCodigo } from '../cotizaciones-ppto/contexto-ppto.js';
import type { ResultadoReprorrateo } from '../cotizaciones-ppto/reprorrateo.js';
import { ReprorrateoService } from '../cotizaciones-ppto/reprorrateo.service.js';
import { PresupuestoMetaHandler } from '../presupuesto-meta/presupuesto-meta.handler.js';
import { recalcularMeta } from '../shared/recalcular-meta.js';
import type { GuardarHojaDto, HojaGuardadaResponseDto } from './hoja.dto.js';
import { planificarHoja, type FilaHoja, type ItemHoja } from './plan-hoja.js';

interface ItemRow {
  id: number;
  id_subfase: number;
  id_paquete: number | null;
  cantidad: string;
  base: string;
  venta: string;
  meta: string | null;
  base_mod: string | null;
  acotacion: string | null;
  subtitulo: string | null;
  tiene_metrado: boolean;
  descripcion: string;
}

/**
 * Hoja del presupuesto (plan 22): guarda de una vez las celdas cambiadas de cualquier subfase, del Base y del Meta. Es **todo o nada**, con
 * el presupuesto bloqueado, y no pisa lo que otra persona guardó. No crea ni borra ítems: eso sigue en `PUT …/categorias-asignadas/:idCat/items`.
 * Las sumas, el Meta, la liquidación y el reparto de cotizaciones siguen las mismas reglas que ese guardado. No emite órdenes.
 */
@Injectable()
export class HojaPresupuestoHandler {
  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly sql: AlmacenSql,
    private readonly meta: PresupuestoMetaHandler,
    private readonly reprorrateo: ReprorrateoService,
  ) {}

  async guardar(idOrCode: string, dto: GuardarHojaDto): Promise<HojaGuardadaResponseDto> {
    const ids = dto.cambios.map((c) => c.id);
    if (new Set(ids).size !== ids.length) {
      throw new BadRequestException({ codigo: 'ITEMS_REPETIDOS', message: 'Hay ítems repetidos en la lista de cambios' });
    }
    const { id, IdPresupuesto } = await this.meta.cargarPresupuesto(idOrCode);
    if (!IdPresupuesto) throw new ConflictException('El presupuesto no tiene código: no se puede guardar su hoja');
    const codigo = String(IdPresupuesto);

    const resultado = await this.db.transaction(async (tx): Promise<{ guardados: number; reprorrateo: ResultadoReprorrateo }> => {
      const ppto = await bloquearPresupuestoPorCodigo(this.sql, tx, codigo);
      if (!ppto) throw new NotFoundException(`Presupuesto ${codigo} no encontrado`);
      if (!ESTADOS_EDITABLES.includes(ppto.estado as EstadoPpto)) {
        throw new ConflictException({
          codigo: 'PRESUPUESTO_NO_EDITABLE',
          message: `El presupuesto ${codigo} está ${ppto.estado}: su hoja solo se consulta. Haga el cambio con una nueva versión o con un presupuesto adicional`,
        });
      }

      const plan = planificarHoja(await this.itemsActuales(tx, codigo, ids), dto.cambios);
      if (plan.sinAntes.length > 0) {
        throw new BadRequestException({ codigo: 'FALTA_VALOR_ANTERIOR', message: 'Falta el valor anterior de alguna celda cambiada', celdas: plan.sinAntes });
      }
      if (plan.conflictos.length > 0) {
        throw new ConflictException({
          codigo: 'HOJA_DESACTUALIZADA',
          message: 'Otra persona cambió alguna de estas celdas. No se guardó nada: elija qué valor queda',
          conflictos: plan.conflictos,
        });
      }
      if (plan.conMetrado.length > 0) {
        throw new ConflictException({
          codigo: 'CANTIDAD_CON_METRADO',
          message: 'Hay partidas con metrado: su cantidad se cambia en la hoja de metrados. No se guardó nada',
          items: plan.conMetrado,
        });
      }
      if (plan.filas.length === 0) return { guardados: 0, reprorrateo: { actualizadas: 0, omitidas: [] } };

      await this.escribirItems(tx, plan.filas);
      await this.sumarBase(tx, codigo, plan.subfases);
      await recalcularMeta(this.sql, tx, codigo);
      return { guardados: plan.filas.length, reprorrateo: await this.reprorrateo.reprorratearPaquetes(tx, ppto, plan.paquetes) };
    });

    return { ...(await this.meta.getMeta(id)), ...resultado };
  }

  private async itemsActuales(tx: Tx, codigo: string, ids: number[]): Promise<Map<number, ItemHoja>> {
    const filas = await sqlTag(this.sql).rows<ItemRow>(
      {
        id: I,
        id_subfase: I,
        id_paquete: IN,
        cantidad: T,
        base: T,
        venta: T,
        meta: TN,
        base_mod: TN,
        acotacion: TN,
        subtitulo: TN,
        tiene_metrado: B,
        descripcion: T,
      },
      tx,
    )`
      SELECT i.id, i.id_detalle_categoria AS id_subfase, i.id_paquete, i."Cantidad"::text AS cantidad, i."CostoUnitario"::text AS base,
             i."PrecioVenta"::text AS venta, i."CostoUnitarioMeta"::text AS meta, i."CostoUnitarioBaseMod"::text AS base_mod,
             i."Acotacion"::text AS acotacion, i."Subtitulo"::text AS subtitulo,
             EXISTS (SELECT 1 FROM ppto_item_metrado m WHERE m.id_item = i.id) AS tiene_metrado, p.descripcion::text AS descripcion
        FROM "ppto_DetalleItems" i JOIN producto p ON p.id = i.id_producto
       WHERE i."IdPresupuesto" = ${codigo}::text AND i.id = ANY(string_to_array(${csv(ids)}::text, ',')::int[])`;
    const numero = (v: string | null) => (v === null ? null : Number(v));
    return new Map(
      filas.map((f) => [
        f.id,
        {
          id: f.id,
          id_subfase: f.id_subfase,
          id_paquete: f.id_paquete,
          Cantidad: Number(f.cantidad),
          CostoUnitario: Number(f.base),
          PrecioVenta: Number(f.venta),
          CostoUnitarioMeta: numero(f.meta),
          CostoUnitarioBaseMod: numero(f.base_mod),
          Acotacion: f.acotacion,
          Subtitulo: f.subtitulo,
          tiene_metrado: f.tiene_metrado,
          descripcion: f.descripcion,
        },
      ]),
    );
  }

  /** Un solo UPDATE para todas las filas (con 2 decimales, como los guarda la lista: «5.00»). `CostoTotalMeta` no se toca aquí: lo escribe `recalcularMeta`. */
  private async escribirItems(tx: Tx, filas: readonly FilaHoja[]): Promise<void> {
    await sqlTag(this.sql).run(tx)`
      UPDATE "ppto_DetalleItems" i
         SET "Cantidad" = round(x."Cantidad", 2), "CostoUnitario" = round(x."CostoUnitario", 2),
             "CostoTotal" = round(x."CostoTotal", 2), "VentaTotal" = round(x."VentaTotal", 2),
             "CostoUnitarioMeta" = round(x."CostoUnitarioMeta", 2), "CostoUnitarioBaseMod" = round(x."CostoUnitarioBaseMod", 2),
             "Acotacion" = x."Acotacion", "Subtitulo" = x."Subtitulo"
        FROM jsonb_to_recordset(${JSON.stringify(filas)}::text::jsonb)
             AS x(id int, "Cantidad" numeric, "CostoUnitario" numeric, "CostoTotal" numeric, "VentaTotal" numeric,
                  "CostoUnitarioMeta" numeric, "CostoUnitarioBaseMod" numeric, "Acotacion" text, "Subtitulo" text)
       WHERE i.id = x.id`;
  }

  /** Costo directo Base de las subfases tocadas y de sus fases. El de la cabecera lo guarda el asistente y lo rehace la aprobación, como hoy. */
  private async sumarBase(tx: Tx, codigo: string, subfases: number[]): Promise<void> {
    if (subfases.length === 0) return;
    const run = sqlTag(this.sql).run(tx);
    const lista = csv(subfases);
    await run`
      UPDATE "ppto_DetalleFasesCate" c
         SET "CostoDirecto" = s.total
        FROM (SELECT id_detalle_categoria AS id, sum("CostoTotal") AS total FROM "ppto_DetalleItems"
               WHERE id_detalle_categoria = ANY(string_to_array(${lista}::text, ',')::int[]) GROUP BY 1) s
       WHERE c.id = s.id`;
    await run`
      UPDATE "ppto_DetalleFases" f
         SET "CostoDirecto" = s.total
        FROM (SELECT "IdPresupuestoDetalle" AS detalle, sum(COALESCE("CostoDirecto", 0)) AS total FROM "ppto_DetalleFasesCate"
               WHERE "IdPresupuesto" = ${codigo}::text GROUP BY 1) s
       WHERE f."IdPresupuestoDetalle" = s.detalle AND f."IdPresupuesto" = ${codigo}::text
         AND s.detalle IN (SELECT "IdPresupuestoDetalle" FROM "ppto_DetalleFasesCate"
                            WHERE id = ANY(string_to_array(${lista}::text, ',')::int[]))`;
  }
}
