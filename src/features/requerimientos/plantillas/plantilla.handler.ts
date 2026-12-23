import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { DB, type Database } from '../../../prisma/prisma.module.js';
import { AlmacenSql, B, I, IN, T, TN, sqlTag, type Tx } from '../../almacen/shared/almacen-sql.js';
import { csv } from '../../almacen/shared/oc-saldos.js';
import type {
  ActualizarPlantillaDto,
  CrearPlantillaDto,
  LineaPlantillaDto,
  LineaPlantillaRespuesta,
  ListarPlantillasQueryDto,
  PlantillaRespuesta,
  PreciosPlantillaDto,
} from './plantilla.dto.js';

const CABECERA = { id: I, id_cliente: I, cliente: T, numero_envio: I, nombre: T, activa: B, total_lineas: I, lineas_sin_cantidad: I, lineas_sin_precio: I } as const;

/**
 * Plantillas de FUR (plan 20, RN-34, RN-81): la lista de materiales de un envío para un cliente. Logística las arma y las mantiene;
 * una obra copia la lista al programar el envío (RN-35). Cantidades y productos con `requerimientos.plantillas · editar`;
 * proveedor y precio con `operaciones.logistica · editar` (T-D10).
 */
@Injectable()
export class PlantillaHandler {
  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly sql: AlmacenSql,
  ) {}

  async listar(query: ListarPlantillasQueryDto): Promise<PlantillaRespuesta[]> {
    const q = sqlTag(this.sql);
    const cliente = query.id_cliente ?? 0;
    const numero = query.numero_envio ?? 0;
    const todas = query.incluir_inactivas === true;
    const filas = await q.rows<Omit<PlantillaRespuesta, 'estado'>>(CABECERA)`
      SELECT p.id, p.id_cliente, COALESCE(c."NombreComercial", c."Anexo", '')::text AS cliente, p.numero_envio, p.nombre::text AS nombre, p.activa,
             (SELECT count(*)::int FROM plantilla_fur_detalle d WHERE d.id_plantilla = p.id) AS total_lineas,
             (SELECT count(*)::int FROM plantilla_fur_detalle d WHERE d.id_plantilla = p.id AND (d.cantidad IS NULL OR d.cantidad <= 0)) AS lineas_sin_cantidad,
             (SELECT count(*)::int FROM plantilla_fur_detalle d WHERE d.id_plantilla = p.id AND (d.id_proveedor IS NULL OR d.precio IS NULL)) AS lineas_sin_precio
        FROM plantilla_fur p JOIN anexos c ON c.id = p.id_cliente
       WHERE (${cliente}::int = 0 OR p.id_cliente = ${cliente}::int)
         AND (${numero}::int = 0 OR p.numero_envio = ${numero}::int)
         AND (${todas}::boolean OR p.activa)
       ORDER BY cliente, p.numero_envio, p.id`;
    return filas.map((f) => ({ ...f, estado: this.estado(f) }));
  }

  async obtener(id: number, tx?: Tx): Promise<PlantillaRespuesta> {
    const q = sqlTag(this.sql);
    const [fila] = await q.rows<Omit<PlantillaRespuesta, 'estado'>>(CABECERA, tx)`
      SELECT p.id, p.id_cliente, COALESCE(c."NombreComercial", c."Anexo", '')::text AS cliente, p.numero_envio, p.nombre::text AS nombre, p.activa,
             (SELECT count(*)::int FROM plantilla_fur_detalle d WHERE d.id_plantilla = p.id) AS total_lineas,
             (SELECT count(*)::int FROM plantilla_fur_detalle d WHERE d.id_plantilla = p.id AND (d.cantidad IS NULL OR d.cantidad <= 0)) AS lineas_sin_cantidad,
             (SELECT count(*)::int FROM plantilla_fur_detalle d WHERE d.id_plantilla = p.id AND (d.id_proveedor IS NULL OR d.precio IS NULL)) AS lineas_sin_precio
        FROM plantilla_fur p JOIN anexos c ON c.id = p.id_cliente WHERE p.id = ${id}::int`;
    if (!fila) throw new NotFoundException(`Plantilla ${id} no encontrada`);
    const lineas = await q.rows<LineaPlantillaRespuesta>(
      { id: I, id_producto: I, codigo: T, descripcion: T, unidad: T, id_grupo: IN, grupo: TN, cantidad: TN, retorna: B, id_proveedor: IN, proveedor: TN, precio: TN, orden: I },
      tx,
    )`
      SELECT d.id, d.id_producto, p.codigo::text AS codigo, p.descripcion::text AS descripcion, COALESCE(u.simbolo, u.codigo)::text AS unidad,
             d.id_grupo, g.nombre::text AS grupo, d.cantidad::text AS cantidad, d.retorna, d.id_proveedor,
             COALESCE(pv."NombreComercial", pv."Anexo")::text AS proveedor, d.precio::text AS precio, d.orden
        FROM plantilla_fur_detalle d
        JOIN producto p ON p.id = d.id_producto
        JOIN unidad_medida u ON u.id = p.id_unidad_medida
        LEFT JOIN grupo_envio g ON g.id = d.id_grupo
        LEFT JOIN anexos pv ON pv.id = d.id_proveedor
       WHERE d.id_plantilla = ${id}::int ORDER BY g.orden NULLS LAST, d.orden, d.id`;
    return { ...fila, estado: this.estado(fila), lineas };
  }

  async grupos(): Promise<Array<{ id: number; nombre: string; id_categoria: number | null; orden: number }>> {
    const q = sqlTag(this.sql);
    return await q.rows<{ id: number; nombre: string; id_categoria: number | null; orden: number }>({ id: I, nombre: T, id_categoria: IN, orden: I })`
      SELECT id, nombre::text AS nombre, id_categoria, orden FROM grupo_envio WHERE activo ORDER BY orden, id`;
  }

  async crear(dto: CrearPlantillaDto, usuario: string): Promise<PlantillaRespuesta> {
    const id = await this.db.transaction(async (tx) => {
      const q = sqlTag(this.sql);
      await this.validarCliente(tx, dto.id_cliente);
      const [existe] = await q.rows<{ id: number }>({ id: I }, tx)`
        SELECT id FROM plantilla_fur WHERE id_cliente = ${dto.id_cliente}::int AND numero_envio = ${dto.numero_envio}::int`;
      if (existe) {
        throw new ConflictException({ codigo: 'PLANTILLA_DUPLICADA', message: `Ese cliente ya tiene la plantilla del envío ${dto.numero_envio} (id ${existe.id}); edítela` });
      }
      await this.validarLineas(tx, dto.lineas);
      const [pl] = await q.rows<{ id: number }>({ id: I }, tx)`
        INSERT INTO plantilla_fur (id_cliente, numero_envio, nombre, creado_por)
        VALUES (${dto.id_cliente}::int, ${dto.numero_envio}::int, ${dto.nombre}::text, ${usuario}::text) RETURNING id`;
      await this.insertarLineas(tx, pl.id, dto.lineas, new Map());
      return pl.id;
    });
    return this.obtener(id);
  }

  async actualizar(id: number, dto: ActualizarPlantillaDto): Promise<PlantillaRespuesta> {
    await this.db.transaction(async (tx) => {
      const q = sqlTag(this.sql);
      const [pl] = await q.rows<{ id: number }>({ id: I }, tx)`SELECT id FROM plantilla_fur WHERE id = ${id}::int FOR UPDATE`;
      if (!pl) throw new NotFoundException(`Plantilla ${id} no encontrada`);
      if (dto.nombre !== undefined || dto.activa !== undefined) {
        await q.run(tx)`
          UPDATE plantilla_fur SET nombre = COALESCE(NULLIF(${dto.nombre ?? ''}::text, ''), nombre),
                 activa = CASE WHEN ${dto.activa !== undefined}::boolean THEN ${dto.activa ?? true}::boolean ELSE activa END, updated_at = now()
           WHERE id = ${id}::int`;
      }
      if (dto.lineas) {
        await this.validarLineas(tx, dto.lineas);
        // Los precios y proveedores son de Logística: lo que se conserva los mantiene.
        const previas = await q.rows<{ id_producto: number; id_proveedor: number | null; precio: string | null }>({ id_producto: I, id_proveedor: IN, precio: TN }, tx)`
          SELECT id_producto, id_proveedor, precio::text AS precio FROM plantilla_fur_detalle WHERE id_plantilla = ${id}::int`;
        await q.run(tx)`DELETE FROM plantilla_fur_detalle WHERE id_plantilla = ${id}::int`;
        await this.insertarLineas(tx, id, dto.lineas, new Map(previas.map((p) => [p.id_producto, p])));
        await q.run(tx)`UPDATE plantilla_fur SET updated_at = now() WHERE id = ${id}::int`;
      }
    });
    return this.obtener(id);
  }

  /** Proveedor y precio de cada producto (Logística, T-D10). Solo toca lo enviado. */
  async precios(id: number, dto: PreciosPlantillaDto): Promise<PlantillaRespuesta> {
    await this.db.transaction(async (tx) => {
      const q = sqlTag(this.sql);
      const [pl] = await q.rows<{ id: number }>({ id: I }, tx)`SELECT id FROM plantilla_fur WHERE id = ${id}::int FOR UPDATE`;
      if (!pl) throw new NotFoundException(`Plantilla ${id} no encontrada`);
      const ids = dto.lineas.map((l) => l.id_producto);
      if (new Set(ids).size !== ids.length) throw new BadRequestException('Hay productos repetidos en los precios');
      await this.validarProveedores(tx, dto.lineas.flatMap((l) => (l.id_proveedor ? [l.id_proveedor] : [])));
      for (const l of dto.lineas) {
        const res = await q.run(tx)`
          UPDATE plantilla_fur_detalle SET
                 id_proveedor = CASE WHEN ${l.id_proveedor !== undefined}::boolean THEN NULLIF(${l.id_proveedor ?? 0}::int, 0) ELSE id_proveedor END,
                 precio = CASE WHEN ${l.precio !== undefined}::boolean THEN (CASE WHEN ${l.precio !== null && l.precio !== undefined}::boolean THEN ${l.precio ?? 0}::numeric END) ELSE precio END
           WHERE id_plantilla = ${id}::int AND id_producto = ${l.id_producto}::int`;
        if (Number(res) === 0) throw new BadRequestException(`El producto ${l.id_producto} no está en la plantilla`);
      }
      await q.run(tx)`UPDATE plantilla_fur SET updated_at = now() WHERE id = ${id}::int`;
    });
    return this.obtener(id);
  }

  // ------------------------------------------------------------------ interno

  private estado(f: { total_lineas: number; lineas_sin_cantidad: number }): 'COMPLETA' | 'INCOMPLETA' {
    return f.total_lineas > 0 && f.lineas_sin_cantidad === 0 ? 'COMPLETA' : 'INCOMPLETA';
  }

  private async insertarLineas(
    tx: Tx,
    idPlantilla: number,
    lineas: readonly LineaPlantillaDto[],
    previas: Map<number, { id_proveedor: number | null; precio: string | null }>,
  ): Promise<void> {
    const q = sqlTag(this.sql);
    let orden = 0;
    for (const l of lineas) {
      orden += 1;
      const prev = previas.get(l.id_producto);
      await q.run(tx)`
        INSERT INTO plantilla_fur_detalle (id_plantilla, id_producto, id_grupo, cantidad, retorna, id_proveedor, precio, orden)
        VALUES (${idPlantilla}::int, ${l.id_producto}::int, NULLIF(${l.id_grupo ?? 0}::int, 0),
                CASE WHEN ${l.cantidad != null}::boolean THEN ${l.cantidad ?? 0}::numeric END, ${l.retorna ?? false}::boolean,
                NULLIF(${prev?.id_proveedor ?? 0}::int, 0), CASE WHEN ${prev?.precio != null}::boolean THEN ${prev?.precio ?? '0'}::numeric END, ${orden}::int)`;
    }
  }

  private async validarCliente(tx: Tx, id: number): Promise<void> {
    const q = sqlTag(this.sql);
    const [c] = await q.rows<{ id: number }>({ id: I }, tx)`SELECT id FROM anexos WHERE id = ${id}::int`;
    if (!c) throw new BadRequestException(`El cliente ${id} no existe`);
  }

  private async validarProveedores(tx: Tx, ids: readonly number[]): Promise<void> {
    const unicos = [...new Set(ids)];
    if (unicos.length === 0) return;
    const q = sqlTag(this.sql);
    const filas = await q.rows<{ id: number }>({ id: I }, tx)`
      SELECT id FROM anexos WHERE id = ANY(string_to_array(${csv(unicos)}::text, ',')::int[]) AND "tipoAnexo" = 'Proveedor'`;
    const hay = new Set(filas.map((f) => f.id));
    const falta = unicos.find((i) => !hay.has(i));
    if (falta !== undefined) throw new BadRequestException(`El proveedor ${falta} no existe o no es un Anexo de tipo Proveedor`);
  }

  private async validarLineas(tx: Tx, lineas: readonly LineaPlantillaDto[]): Promise<void> {
    const ids = lineas.map((l) => l.id_producto);
    if (new Set(ids).size !== ids.length) throw new BadRequestException('Hay productos repetidos en la plantilla');
    if (ids.length === 0) return;
    const q = sqlTag(this.sql);
    const prods = await q.rows<{ id: number; estado: boolean }>({ id: I, estado: B }, tx)`
      SELECT id, estado FROM producto WHERE id = ANY(string_to_array(${csv(ids)}::text, ',')::int[])`;
    const porId = new Map(prods.map((p) => [p.id, p]));
    for (const id of ids) {
      const p = porId.get(id);
      if (!p) throw new BadRequestException(`El producto ${id} no existe`);
      if (!p.estado) throw new BadRequestException(`El producto ${id} está inactivo`);
    }
    const grupos = [...new Set(lineas.flatMap((l) => (l.id_grupo ? [l.id_grupo] : [])))];
    if (grupos.length > 0) {
      const g = await q.rows<{ id: number }>({ id: I }, tx)`SELECT id FROM grupo_envio WHERE id = ANY(string_to_array(${csv(grupos)}::text, ',')::int[])`;
      const hay = new Set(g.map((x) => x.id));
      const falta = grupos.find((x) => !hay.has(x));
      if (falta !== undefined) throw new BadRequestException(`El grupo ${falta} no existe`);
    }
  }
}
