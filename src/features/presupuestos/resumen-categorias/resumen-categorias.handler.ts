import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { AuthUser } from '../../../platform/auth/jwt/auth-user.js';
import { toVarchar } from '../../../platform/db/varchar-helpers.js';
import { DB, type Database } from '../../../prisma/prisma.module.js';
import { AlmacenSql, B, I, IN, T, TN, sqlTag, type Tx } from '../../almacen/shared/almacen-sql.js';
import { ESTADOS_EDITABLES, type EstadoPpto } from '../aprobacion/estados.js';
import { bloquearPresupuestoPorCodigo } from '../cotizaciones-ppto/contexto-ppto.js';
import { ReprorrateoService } from '../cotizaciones-ppto/reprorrateo.service.js';
import { asignarItemsNuevos } from '../procura/generar-paquetes.js';
import { nombreDesdeCategoria } from '../procura/shared/paquetes.js';
import { redondear2 } from '../shared/costos-meta.js';
import { recalcularMeta } from '../shared/recalcular-meta.js';
import type {
  CatalogoCategoriaResumenDto,
  FilaResumenCategoriaDto,
  GuardarResumenCategoriasDto,
  ResumenCategoriasResponseDto,
} from './resumen-categorias.dto.js';
import {
  FASE_RESUMEN_CODIGO,
  FASE_RESUMEN_NOMBRE,
  calcularConIgv,
  codigoProductoGlobal,
  esEstructuraResumen,
  sumarResumen,
} from './resumen-categorias.js';

interface PresupuestoHeaderRow {
  id: number;
  IdPresupuesto: string | null;
  estado_ppto: string;
  id_empresa: number | null;
  CodCentroCtoPrincipal: string | null;
  CodCentroCto: string | null;
  id_centro_costo: number | null;
}

interface CategoriaRow {
  id: number;
  codigo: string;
  descripcion: string | null;
}

interface ItemActualRow {
  id_item: number;
  id_subfase: number;
  id_detalle_fase: number;
  codigo_fase: string | null;
  codigo_fase_categoria: string | null;
  id_categoria: number;
  id_producto: number;
  id_paquete: number | null;
  categoria_nombre: string;
  etiqueta: string;
  cantidad: string;
  monto_sin_igv: string;
  bloqueada: boolean;
}

interface SubfaseVaciaRow {
  id_subfase: number;
  codigo_fase: string | null;
}

interface BloqueosRow {
  cotizaciones: number;
  compras: number;
  metrados: number;
}

const f2 = (n: number): string => redondear2(n).toFixed(2);

/** Orden natural del catálogo de categorías: primero por el número inicial de la descripción («2.» antes que «10.»). */
function ordenarCategorias(cats: readonly CategoriaRow[]): CategoriaRow[] {
  const num = (c: CategoriaRow) => Number(/^\s*(\d+)/.exec(c.descripcion ?? '')?.[1] ?? Number.MAX_SAFE_INTEGER);
  return [...cats].sort((a, b) => num(a) - num(b) || (a.descripcion ?? '').localeCompare(b.descripcion ?? '') || a.id - b.id);
}

/**
 * Resumen por categorías (carga rápida de Presupuestos Base y Meta): cada fila (Categoría + Etiqueta + Monto sin IGV)
 * se guarda internamente como una subfase y un ítem global `1 GLB × Monto` bajo la fase `RESUMEN-CAT`.
 * Al aprobar el presupuesto, Procura genera los paquetes automáticamente sin cambiar ninguna otra parte del sistema.
 */
@Injectable()
export class ResumenCategoriasHandler {
  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly sql: AlmacenSql,
    private readonly reprorrateo: ReprorrateoService,
  ) {}

  async obtener(idOrCode: string): Promise<ResumenCategoriasResponseDto> {
    const ppto = await this.cargarPresupuesto(idOrCode);
    const codigo = ppto.IdPresupuesto;
    if (!codigo) throw new ConflictException('El presupuesto no tiene código: guárdelo antes de abrir el resumen por categorías');

    const [catalogoRaw, items, subfasesVacias, bloqueos, contractual] = await Promise.all([
      this.leerCategorias(),
      this.leerItemsActuales(codigo),
      this.leerSubfasesVacias(codigo),
      this.leerBloqueos(codigo),
      this.leerContractual(ppto.id_centro_costo),
    ]);

    const categorias_catalogo: CatalogoCategoriaResumenDto[] = ordenarCategorias(catalogoRaw).map((c) => ({
      id: c.id,
      codigo: c.codigo,
      descripcion: c.descripcion ?? c.codigo,
      nombre_corto: nombreDesdeCategoria(c.descripcion, c.codigo),
    }));

    const tiene_detalle_avanzado = !this.esResumen(items, subfasesVacias);
    const filas: FilaResumenCategoriaDto[] = tiene_detalle_avanzado
      ? this.agruparReferencia(items, bloqueos.length > 0)
      : items.map((i) => ({
          id_item: i.id_item,
          id_subfase: i.id_subfase,
          id_categoria: i.id_categoria,
          categoria_nombre: i.categoria_nombre,
          etiqueta: i.etiqueta,
          monto_sin_igv: f2(Number(i.monto_sin_igv)),
          monto_con_igv: f2(calcularConIgv(Number(i.monto_sin_igv))),
          bloqueada: i.bloqueada,
        }));

    const totales = sumarResumen(filas.map((f) => Number(f.monto_sin_igv)));
    return {
      id: ppto.id,
      id_presupuesto: codigo,
      estado_ppto: ppto.estado_ppto,
      editable: ESTADOS_EDITABLES.includes(ppto.estado_ppto as EstadoPpto),
      tiene_detalle_avanzado,
      bloqueos,
      categorias_catalogo,
      filas,
      total_sin_igv: f2(totales.total_sin_igv),
      total_con_igv: f2(totales.total_con_igv),
      monto_contractual: contractual !== null ? f2(Number(contractual)) : null,
    };
  }

  async guardar(idOrCode: string, dto: GuardarResumenCategoriasDto, user?: AuthUser): Promise<ResumenCategoriasResponseDto> {
    const pptoInicial = await this.cargarPresupuesto(idOrCode);
    const codigo = pptoInicial.IdPresupuesto;
    if (!codigo) throw new ConflictException('El presupuesto no tiene código: guárdelo antes de guardar el resumen por categorías');

    const usuario = user?.usuario ?? 'SISTEMA';
    const lote = randomUUID().slice(0, 8);

    await this.db.transaction(async (tx) => {
      const q = sqlTag(this.sql);
      const bloqueado = await bloquearPresupuestoPorCodigo(this.sql, tx, codigo);
      if (!bloqueado) throw new NotFoundException(`Presupuesto ${codigo} no encontrado`);
      if (!ESTADOS_EDITABLES.includes(bloqueado.estado as EstadoPpto)) {
        throw new ConflictException({
          codigo: 'PRESUPUESTO_NO_EDITABLE',
          message: `El presupuesto ${codigo} está ${bloqueado.estado}: solo se consulta. Cree una nueva versión para editarlo`,
        });
      }

      const idsCategoria = [...new Set(dto.filas.map((f) => f.id_categoria))];
      const mapaCategorias = await this.validarCategorias(tx, idsCategoria);

      const filasNorm = dto.filas.map((f) => {
        const etiqueta = f.etiqueta.trim().replace(/\s+/g, ' ').toUpperCase();
        if (!etiqueta) throw new BadRequestException('Cada fila debe tener una etiqueta o nombre');
        return {
          id_item: f.id_item ?? null,
          id_categoria: f.id_categoria,
          etiqueta,
          monto: redondear2(f.monto_sin_igv),
        };
      });

      const itemsActuales = await this.leerItemsActuales(codigo, tx);
      const subfasesVacias = await this.leerSubfasesVacias(codigo, tx);
      const tieneAvanzado = !this.esResumen(itemsActuales, subfasesVacias);

      if (tieneAvanzado) {
        const bloqueos = await this.leerBloqueos(codigo, tx);
        if (bloqueos.length > 0) {
          throw new ConflictException({
            codigo: 'RESUMEN_BLOQUEADO',
            message: `No se puede reemplazar el presupuesto por el resumen: ${bloqueos.join('; ')}`,
            bloqueos,
          });
        }
        if (dto.reemplazar !== true) {
          throw new ConflictException({
            codigo: 'PRESUPUESTO_CON_PARTIDAS',
            message: 'El presupuesto ya tiene partidas detalladas: confirme que desea reemplazarlas por el resumen por categorías',
          });
        }
        await q.run(tx)`DELETE FROM "ppto_DetalleItems" WHERE "IdPresupuesto" = ${codigo}::text`;
        await q.run(tx)`DELETE FROM "ppto_DetalleFasesCate" WHERE "IdPresupuesto" = ${codigo}::text`;
        await q.run(tx)`DELETE FROM "ppto_DetalleFases" WHERE "IdPresupuesto" = ${codigo}::text`;
      }

      const actualesPorId = tieneAvanzado
        ? new Map<number, ItemActualRow>()
        : new Map(itemsActuales.map((i) => [i.id_item, i]));

      const idsConservados = new Set<number>();
      for (const f of filasNorm) {
        if (f.id_item !== null && actualesPorId.has(f.id_item)) {
          if (idsConservados.has(f.id_item)) {
            throw new BadRequestException('Hay filas repetidas con el mismo identificador de ítem');
          }
          idsConservados.add(f.id_item);
        }
      }

      // Eliminaciones: validar que ninguna fila quitada tenga cotizaciones, compras o metrados.
      for (const actual of actualesPorId.values()) {
        if (idsConservados.has(actual.id_item)) continue;
        if (actual.bloqueada) {
          throw new ConflictException(`No se puede quitar «${actual.etiqueta}» porque ya tiene cotizaciones, compras o metrados`);
        }
        await q.run(tx)`DELETE FROM "ppto_DetalleItems" WHERE id = ${actual.id_item}::int`;
        await q.run(tx)`DELETE FROM "ppto_DetalleFasesCate" WHERE id = ${actual.id_subfase}::int`;
      }

      if (filasNorm.length === 0) {
        await q.run(tx)`DELETE FROM "ppto_DetalleFasesCate" WHERE "IdPresupuesto" = ${codigo}::text AND "IdpptoFase" = ${FASE_RESUMEN_CODIGO}::text`;
        await q.run(tx)`DELETE FROM "ppto_DetalleFases" WHERE "IdPresupuesto" = ${codigo}::text AND "IdpptoFase" = ${FASE_RESUMEN_CODIGO}::text`;
        await q.run(tx)`UPDATE "ppto_Principal" SET "CostoDirecto" = 0 WHERE "IdPresupuesto" = ${codigo}::text`;
        await recalcularMeta(this.sql, tx, codigo);
        await this.guardarContractual(tx, pptoInicial.id_centro_costo, codigo, dto.monto_contractual, usuario);
        return;
      }

      const idGlb = await this.obtenerUnidadGlobal(tx);
      await this.asegurarFaseMaestra(tx);
      const detalleFase = await this.asegurarDetalleFase(tx, pptoInicial, usuario, lote);
      const productosPorCat = await this.asegurarProductosGlobales(tx, mapaCategorias, idGlb);

      const nuevosIds: number[] = [];
      const paquetesTocados = new Set<number>();

      for (const [idx, fila] of filasNorm.entries()) {
        const prodId = productosPorCat.get(fila.id_categoria);
        if (!prodId) throw new BadRequestException(`No se pudo resolver el producto global para la categoría ${fila.id_categoria}`);
        const itemNum = String(idx + 1).padStart(2, '0');
        const montoTxt = f2(fila.monto);
        const actual = fila.id_item !== null ? actualesPorId.get(fila.id_item) : undefined;

        if (actual) {
          if (actual.id_categoria !== fila.id_categoria && actual.bloqueada) {
            throw new ConflictException(`No se puede cambiar la categoría de «${actual.etiqueta}» porque ya tiene cotizaciones, compras o metrados`);
          }
          await q.run(tx)`
            UPDATE "ppto_DetalleItems"
               SET "Item" = ${itemNum}::text,
                   "Orden" = ${idx + 1}::int,
                   id_producto = ${prodId}::int,
                   id_unidad_medida = ${idGlb}::int,
                   "Cantidad" = 1.00,
                   "CostoUnitario" = ${montoTxt}::numeric,
                   "CostoTotal" = ${montoTxt}::numeric,
                   "CostoUnitarioMeta" = ${montoTxt}::numeric,
                   "CostoTotalMeta" = ${montoTxt}::numeric,
                   "Acotacion" = ${fila.etiqueta}::text
             WHERE id = ${actual.id_item}::int`;
          await q.run(tx)`
            UPDATE "ppto_DetalleFasesCate"
               SET "CostoDirecto" = ${montoTxt}::numeric,
                   "CostoDirectoMeta" = ${montoTxt}::numeric
             WHERE id = ${actual.id_subfase}::int`;
          if (actual.codigo_fase_categoria) {
            if (actual.codigo_fase_categoria.startsWith('CAT-R-')) {
              await q.run(tx)`
                UPDATE "ppto_FasesCategorias"
                   SET "Descripcion" = ${fila.etiqueta}::text
                 WHERE "IdpptoFaseCategoria" = ${actual.codigo_fase_categoria}::text`;
            } else {
              const catCode = `CAT-R-${lote}-${idx}`;
              await q.run(tx)`
                INSERT INTO "ppto_FasesCategorias" ("IdpptoFaseCategoria", "IdpptoFase", "Descripcion")
                VALUES (${catCode}::text, ${FASE_RESUMEN_CODIGO}::text, ${fila.etiqueta}::text)`;
              await q.run(tx)`
                UPDATE "ppto_DetalleFasesCate"
                   SET "IdpptoFaseCategoria" = ${catCode}::text
                 WHERE id = ${actual.id_subfase}::int`;
            }
          }
          if (actual.id_paquete !== null) paquetesTocados.add(actual.id_paquete);
        } else {
          const catCode = `CAT-R-${lote}-${idx}`;
          const dfcCode = `DFC-R-${lote}-${idx}`;
          await q.run(tx)`
            INSERT INTO "ppto_FasesCategorias" ("IdpptoFaseCategoria", "IdpptoFase", "Descripcion")
            VALUES (${catCode}::text, ${FASE_RESUMEN_CODIGO}::text, ${fila.etiqueta}::text)`;
          const [sub] = await q.rows<{ id: number }>({ id: I }, tx)`
            INSERT INTO "ppto_DetalleFasesCate" (
              "IdPresupuestoDetalleCategoria", "IdPresupuesto", "IdPresupuestoDetalle", id_empresa,
              "CodCentroCtoPrincipal", "CodCentroCto", id_centro_costo, "IdpptoFase", "IdpptoFaseCategoria",
              "CostoDirecto", "CostoDirectoMeta", "Usuario", "FechaCreacion"
            ) VALUES (
              ${dfcCode}::text, ${codigo}::text, ${detalleFase.codigo}::text, NULLIF(${pptoInicial.id_empresa ?? 0}::int, 0),
              NULLIF(${pptoInicial.CodCentroCtoPrincipal ?? ''}::text, ''), NULLIF(${pptoInicial.CodCentroCto ?? ''}::text, ''),
              NULLIF(${pptoInicial.id_centro_costo ?? 0}::int, 0), ${FASE_RESUMEN_CODIGO}::text, ${catCode}::text,
              ${montoTxt}::numeric, ${montoTxt}::numeric, ${usuario}::text, ${new Date().toISOString()}::text
            ) RETURNING id`;
          const [item] = await q.rows<{ id: number }>({ id: I }, tx)`
            INSERT INTO "ppto_DetalleItems" (
              id_detalle_categoria, "IdPresupuesto", id_producto, id_unidad_medida, "Item",
              "Cantidad", "CostoUnitario", "PrecioVenta", "CostoTotal", "VentaTotal",
              "CostoUnitarioMeta", "CostoTotalMeta", "Orden", "Acotacion"
            ) VALUES (
              ${sub.id}::int, ${codigo}::text, ${prodId}::int, ${idGlb}::int, ${itemNum}::text,
              1.00, ${montoTxt}::numeric, 0.00, ${montoTxt}::numeric, 0.00,
              ${montoTxt}::numeric, ${montoTxt}::numeric, ${idx + 1}::int, ${fila.etiqueta}::text
            ) RETURNING id`;
          nuevosIds.push(item.id);
        }
      }

      // Recalcular costo directo de la fase y del presupuesto.
      await q.run(tx)`
        UPDATE "ppto_DetalleFases" f
           SET "CostoDirecto" = COALESCE((
             SELECT SUM(COALESCE(c."CostoDirecto", 0))
               FROM "ppto_DetalleFasesCate" c
              WHERE c."IdPresupuestoDetalle" = f."IdPresupuestoDetalle"
           ), 0)
         WHERE f.id = ${detalleFase.id}::int`;
      await q.run(tx)`
        UPDATE "ppto_Principal" p
           SET "CostoDirecto" = COALESCE((
             SELECT SUM(COALESCE(f."CostoDirecto", 0))
               FROM "ppto_DetalleFases" f
              WHERE f."IdPresupuesto" = ${codigo}::text
           ), 0)
         WHERE p."IdPresupuesto" = ${codigo}::text`;

      await recalcularMeta(this.sql, tx, codigo);
      if (nuevosIds.length > 0) await asignarItemsNuevos(this.sql, tx, codigo, nuevosIds);
      if (paquetesTocados.size > 0) await this.reprorrateo.reprorratearPaquetes(tx, bloqueado, [...paquetesTocados]);
      await this.guardarContractual(tx, pptoInicial.id_centro_costo, codigo, dto.monto_contractual, usuario);
    });

    return this.obtener(codigo);
  }

  // ---------------------------------------------------------------- consultas internas

  private async cargarPresupuesto(idOrCode: string): Promise<PresupuestoHeaderRow> {
    const orm = this.db.orm.public.ppto_Principal;
    const n = Number(idOrCode);
    const p = (await orm.first({ IdPresupuesto: toVarchar(idOrCode) })) ?? (Number.isInteger(n) ? await orm.first({ id: n }) : null);
    if (!p) throw new NotFoundException(`Presupuesto ${idOrCode} no encontrado`);
    return {
      id: p.id,
      IdPresupuesto: p.IdPresupuesto ? String(p.IdPresupuesto) : null,
      estado_ppto: String(p.estado_ppto),
      id_empresa: p.id_empresa ?? null,
      CodCentroCtoPrincipal: p.CodCentroCtoPrincipal ? String(p.CodCentroCtoPrincipal) : null,
      CodCentroCto: p.CodCentroCto ? String(p.CodCentroCto) : null,
      id_centro_costo: p.id_centro_costo ?? null,
    };
  }

  private async leerContractual(idCentroCosto: number | null, tx?: Tx): Promise<string | null> {
    if (idCentroCosto === null) return null;
    const [fila] = await sqlTag(this.sql).rows<{ monto: string }>({ monto: T }, tx)`
      SELECT monto::text AS monto
        FROM gerencia_comercial
       WHERE id_centro_costo = ${idCentroCosto}::int AND vigente IS TRUE
       LIMIT 1`;
    return fila?.monto ?? null;
  }

  private async guardarContractual(
    tx: Tx,
    idCentroCosto: number | null,
    codigo: string,
    monto: number | null | undefined,
    usuario: string,
  ): Promise<void> {
    if (monto === undefined || monto === null || idCentroCosto === null) return;
    const actual = await this.leerContractual(idCentroCosto, tx);
    const nuevo = redondear2(monto);
    if (actual !== null && redondear2(Number(actual)) === nuevo) return;
    const q = sqlTag(this.sql);
    const motivo = actual === null ? 'Registrado desde Presupuesto (Por categorías)' : 'Actualizado desde Presupuesto (Por categorías)';
    await q.run(tx)`UPDATE gerencia_comercial SET vigente = NULL WHERE id_centro_costo = ${idCentroCosto}::int AND vigente IS TRUE`;
    await q.run(tx)`
      INSERT INTO gerencia_comercial (id_centro_costo, monto, referencia, motivo, por, vigente)
      VALUES (${idCentroCosto}::int, ${f2(nuevo)}::numeric, ${codigo}::text, ${motivo}::text, ${usuario}::text, true)`;
  }

  private leerCategorias(tx?: Tx): Promise<CategoriaRow[]> {
    return sqlTag(this.sql).rows<CategoriaRow>({ id: I, codigo: T, descripcion: TN }, tx)`
      SELECT id, codigo::text AS codigo, descripcion::text AS descripcion FROM categoria ORDER BY id`;
  }

  private async validarCategorias(tx: Tx, ids: readonly number[]): Promise<Map<number, CategoriaRow>> {
    if (ids.length === 0) return new Map();
    const csv = ids.join(',');
    const encontradas = await sqlTag(this.sql).rows<CategoriaRow>({ id: I, codigo: T, descripcion: TN }, tx)`
      SELECT id, codigo::text AS codigo, descripcion::text AS descripcion
        FROM categoria
       WHERE id = ANY(string_to_array(${csv}::text, ',')::int[])`;
    const mapa = new Map(encontradas.map((c) => [c.id, c]));
    const faltan = ids.filter((id) => !mapa.has(id));
    if (faltan.length > 0) throw new BadRequestException(`Categoría(s) no encontrada(s): ${faltan.join(', ')}`);
    return mapa;
  }

  private async obtenerUnidadGlobal(tx: Tx): Promise<number> {
    const [um] = await sqlTag(this.sql).rows<{ id: number }>({ id: I }, tx)`
      SELECT id
        FROM unidad_medida
       WHERE UPPER(codigo) = 'GLB' OR UPPER(descripcion) LIKE 'GLOBAL%'
       ORDER BY (UPPER(codigo) = 'GLB') DESC, id
       LIMIT 1`;
    if (!um) throw new ConflictException('No existe la unidad de medida Global (GLB) en el catálogo');
    return um.id;
  }

  private async asegurarFaseMaestra(tx: Tx): Promise<void> {
    await sqlTag(this.sql).run(tx)`
      INSERT INTO "ppto_Fases" ("IdpptoFase", "FaseProyecto")
      VALUES (${FASE_RESUMEN_CODIGO}::text, ${FASE_RESUMEN_NOMBRE}::text)
      ON CONFLICT ("IdpptoFase") DO NOTHING`;
  }

  private async asegurarDetalleFase(
    tx: Tx,
    ppto: PresupuestoHeaderRow,
    usuario: string,
    lote: string,
  ): Promise<{ id: number; codigo: string }> {
    const q = sqlTag(this.sql);
    const [existente] = await q.rows<{ id: number; codigo: string }>({ id: I, codigo: T }, tx)`
      SELECT id, "IdPresupuestoDetalle"::text AS codigo
        FROM "ppto_DetalleFases"
       WHERE "IdPresupuesto" = ${ppto.IdPresupuesto ?? ''}::text AND "IdpptoFase" = ${FASE_RESUMEN_CODIGO}::text
       ORDER BY id
       LIMIT 1`;
    if (existente) return existente;

    const codigoDetalle = `DF-R-${lote}`;
    const [creada] = await q.rows<{ id: number }>({ id: I }, tx)`
      INSERT INTO "ppto_DetalleFases" (
        "IdPresupuestoDetalle", "IdPresupuesto", id_empresa, "CodCentroCtoPrincipal", "CodCentroCto",
        id_centro_costo, "IdpptoFase", "CostoDirecto", "Usuario", "FechaCreacion"
      ) VALUES (
        ${codigoDetalle}::text, ${ppto.IdPresupuesto ?? ''}::text, NULLIF(${ppto.id_empresa ?? 0}::int, 0),
        NULLIF(${ppto.CodCentroCtoPrincipal ?? ''}::text, ''), NULLIF(${ppto.CodCentroCto ?? ''}::text, ''),
        NULLIF(${ppto.id_centro_costo ?? 0}::int, 0), ${FASE_RESUMEN_CODIGO}::text, 0.00,
        ${usuario}::text, ${new Date().toISOString()}::text
      ) RETURNING id`;
    return { id: creada.id, codigo: codigoDetalle };
  }

  private async asegurarProductosGlobales(
    tx: Tx,
    categorias: ReadonlyMap<number, CategoriaRow>,
    idGlb: number,
  ): Promise<Map<number, number>> {
    const q = sqlTag(this.sql);
    const mapa = new Map<number, number>();
    for (const [idCat, cat] of categorias) {
      const code = codigoProductoGlobal(idCat);
      const desc = `SERVICIO GLOBAL - ${nombreDesdeCategoria(cat.descripcion, cat.codigo)}`.slice(0, 200);
      await q.run(tx)`
        INSERT INTO producto (codigo, descripcion, id_categoria, id_unidad_medida, tipo_producto, estado)
        VALUES (${code}::text, ${desc}::text, ${idCat}::int, ${idGlb}::int, 'SERVICIO', true)
        ON CONFLICT (codigo) DO NOTHING`;
      const [prod] = await q.rows<{ id: number }>({ id: I }, tx)`
        SELECT id FROM producto WHERE codigo = ${code}::text LIMIT 1`;
      if (prod) mapa.set(idCat, prod.id);
    }
    return mapa;
  }

  private leerItemsActuales(codigo: string, tx?: Tx): Promise<ItemActualRow[]> {
    return sqlTag(this.sql).rows<ItemActualRow>(
      {
        id_item: I,
        id_subfase: I,
        id_detalle_fase: I,
        codigo_fase: TN,
        codigo_fase_categoria: TN,
        id_categoria: I,
        id_producto: I,
        id_paquete: IN,
        categoria_nombre: T,
        etiqueta: T,
        cantidad: T,
        monto_sin_igv: T,
        bloqueada: B,
      },
      tx,
    )`
      SELECT i.id AS id_item,
             i.id_detalle_categoria AS id_subfase,
             df.id AS id_detalle_fase,
             df."IdpptoFase"::text AS codigo_fase,
             dfc."IdpptoFaseCategoria"::text AS codigo_fase_categoria,
             pr.id_categoria,
             i.id_producto,
             i.id_paquete,
             COALESCE(cat.descripcion, cat.codigo)::text AS categoria_nombre,
             COALESCE(NULLIF(TRIM(i."Acotacion"), ''), fc."Descripcion", pr.descripcion)::text AS etiqueta,
             COALESCE(i."Cantidad", 0)::text AS cantidad,
             COALESCE(i."CostoTotalMeta", i."CostoTotal", 0)::text AS monto_sin_igv,
             (
               i.id_ppto_cot_detalle_ganadora IS NOT NULL
               OR EXISTS (SELECT 1 FROM ppto_cotizacion_detalle cd WHERE cd.id_ppto_item = i.id)
               OR EXISTS (SELECT 1 FROM requerimiento_detalle rd WHERE rd.id_ppto_item = i.id OR rd.id_ppto_detalle_categoria = i.id_detalle_categoria)
               OR EXISTS (SELECT 1 FROM "ordenCompraDetalle" od WHERE od.id_ppto_detalle_categoria = i.id_detalle_categoria)
               OR EXISTS (SELECT 1 FROM almacen_documento_detalle ad WHERE ad.id_ppto_detalle_categoria = i.id_detalle_categoria)
               OR EXISTS (SELECT 1 FROM ppto_item_metrado m WHERE m.id_item = i.id)
             ) AS bloqueada
        FROM "ppto_DetalleItems" i
        JOIN "ppto_DetalleFasesCate" dfc ON dfc.id = i.id_detalle_categoria
        JOIN "ppto_DetalleFases" df ON df."IdPresupuestoDetalle" = dfc."IdPresupuestoDetalle"
        LEFT JOIN "ppto_FasesCategorias" fc ON fc."IdpptoFaseCategoria" = dfc."IdpptoFaseCategoria"
        JOIN producto pr ON pr.id = i.id_producto
        JOIN categoria cat ON cat.id = pr.id_categoria
       WHERE i."IdPresupuesto" = ${codigo}::text
       ORDER BY i."Orden", i.id`;
  }

  private leerSubfasesVacias(codigo: string, tx?: Tx): Promise<SubfaseVaciaRow[]> {
    return sqlTag(this.sql).rows<SubfaseVaciaRow>({ id_subfase: I, codigo_fase: TN }, tx)`
      SELECT dfc.id AS id_subfase, dfc."IdpptoFase"::text AS codigo_fase
        FROM "ppto_DetalleFasesCate" dfc
       WHERE dfc."IdPresupuesto" = ${codigo}::text
         AND NOT EXISTS (SELECT 1 FROM "ppto_DetalleItems" i WHERE i.id_detalle_categoria = dfc.id)`;
  }

  private async leerBloqueos(codigo: string, tx?: Tx): Promise<string[]> {
    const [b] = await sqlTag(this.sql).rows<BloqueosRow>({ cotizaciones: I, compras: I, metrados: I }, tx)`
      WITH sub AS (SELECT id FROM "ppto_DetalleFasesCate" WHERE "IdPresupuesto" = ${codigo}::text),
           it AS (SELECT id FROM "ppto_DetalleItems" WHERE "IdPresupuesto" = ${codigo}::text)
      SELECT (SELECT count(*)::int FROM ppto_cotizacion c JOIN "ppto_Principal" p ON p.id = c.id_presupuesto WHERE p."IdPresupuesto" = ${codigo}::text) AS cotizaciones,
             (SELECT count(*)::int FROM requerimiento_detalle WHERE id_ppto_item IN (SELECT id FROM it) OR id_ppto_detalle_categoria IN (SELECT id FROM sub))
               + (SELECT count(*)::int FROM "ordenCompraDetalle" WHERE id_ppto_detalle_categoria IN (SELECT id FROM sub))
               + (SELECT count(*)::int FROM almacen_documento_detalle WHERE id_ppto_detalle_categoria IN (SELECT id FROM sub)) AS compras,
             (SELECT count(*)::int FROM ppto_item_metrado WHERE id_item IN (SELECT id FROM it)) AS metrados`;
    const lista: string[] = [];
    if (b.cotizaciones > 0) lista.push(`El presupuesto tiene cotizaciones (${b.cotizaciones})`);
    if (b.compras > 0) lista.push(`Hay requerimientos, órdenes o salidas de almacén (${b.compras} líneas)`);
    if (b.metrados > 0) lista.push(`Hay partidas con metrado (${b.metrados})`);
    return lista;
  }

  private esResumen(items: readonly ItemActualRow[], subfasesVacias: readonly SubfaseVaciaRow[]): boolean {
    if (subfasesVacias.length > 0) return false;
    if (items.length === 0) return true;
    const porFase = new Map<string, Map<number, { items: number; cantidadUnica: boolean }>>();
    for (const i of items) {
      const claveFase = i.codigo_fase ?? '';
      let subs = porFase.get(claveFase);
      if (!subs) {
        subs = new Map();
        porFase.set(claveFase, subs);
      }
      const actual = subs.get(i.id_subfase) ?? { items: 0, cantidadUnica: true };
      actual.items += 1;
      actual.cantidadUnica = actual.cantidadUnica && Number(i.cantidad) === 1;
      subs.set(i.id_subfase, actual);
    }
    return esEstructuraResumen(
      [...porFase.entries()].map(([codigoFase, subs]) => ({
        codigoFase: codigoFase || null,
        subfases: [...subs.values()],
      })),
    );
  }

  /** Solo para mostrar referencia cuando el presupuesto ya tiene partidas detalladas. */
  private agruparReferencia(items: readonly ItemActualRow[], conBloqueos: boolean): FilaResumenCategoriaDto[] {
    const mapa = new Map<number, { id_categoria: number; categoria_nombre: string; centimos: number }>();
    for (const i of items) {
      const g = mapa.get(i.id_categoria) ?? { id_categoria: i.id_categoria, categoria_nombre: i.categoria_nombre, centimos: 0 };
      g.centimos += Math.round(Number(i.monto_sin_igv) * 100);
      mapa.set(i.id_categoria, g);
    }
    return [...mapa.values()].map((g) => {
      const sinIgv = g.centimos / 100;
      return {
        id_item: 0,
        id_subfase: 0,
        id_categoria: g.id_categoria,
        categoria_nombre: g.categoria_nombre,
        etiqueta: nombreDesdeCategoria(g.categoria_nombre, ''),
        monto_sin_igv: f2(sinIgv),
        monto_con_igv: f2(calcularConIgv(sinIgv)),
        bloqueada: conBloqueos,
      };
    });
  }
}
