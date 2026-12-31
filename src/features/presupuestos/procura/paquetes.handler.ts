import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { AuthUser } from '../../../platform/auth/jwt/auth-user.js';
import { DB, type Database } from '../../../prisma/prisma.module.js';
import { AlmacenSql, I, IN, T, TN, sqlTag, type Tx } from '../../almacen/shared/almacen-sql.js';
import { bloquearPresupuesto, leerPresupuesto, subpartidaPresupuesto, type PresupuestoBloqueado } from '../cotizaciones-ppto/contexto-ppto.js';
import { esAprobado } from '../aprobacion/estados.js';
import { EnviosHandler } from '../../operaciones-obra/envios/envios.handler.js';
import { cargarProcura, type DatosProcura, type ItemProcura, type PaqueteProcura } from './carga-procura.js';
import { asignarItems, generarPaquetes, insertarPaquete } from './generar-paquetes.js';
import type {
  AsignarItemsDto,
  BandejaProcuraDto,
  CreatePaqueteDto,
  EstadoBandeja,
  FiltroItemsDto,
  GenerarPaquetesResponseDto,
  HojasProcuraDto,
  ItemProcuraDto,
  PaqueteCreadoResponseDto,
  PaquetesUnidosResponseDto,
  ResumenProcuraDto,
  UnirPaqueteDto,
  UpdatePaqueteDto,
} from './paquetes.dto.js';
import { exigirPresupuestoAprobado, type EstadoPaquete } from './shared/estado-paquete.js';
import { nombreUnion } from './shared/nombre-union.js';
import { siguienteCodigo, validarMovimiento, type Modalidad, type PaqueteDestino } from './shared/paquetes.js';
import { armarResumen } from './shared/resumen-paquetes.js';

const itemDto = (i: ItemProcura): ItemProcuraDto => ({
  id: i.id,
  id_paquete: i.idPaquete,
  id_fase: i.idFase,
  fase: i.fase,
  id_subfase: i.idSubfase,
  subfase: i.subfase,
  numero: i.numero,
  codigo: i.codigo,
  descripcion: i.descripcion,
  unidad: i.unidad,
  tiene_metrado: i.tieneMetrado,
  id_categoria: i.idCategoria,
  categoria: i.categoria,
  cantidad: i.cantidad,
  pu_meta: i.puMeta,
  total_meta: i.totalMeta,
  adjudicado: i.adjudicado,
  cubierto: i.cubierto,
  proveedor: i.proveedor,
});

const conCotizaciones = (nombre: string, que = 'sus ítems o su modalidad') =>
  new ConflictException({
    codigo: 'PAQUETE_CON_COTIZACIONES',
    message: `El paquete «${nombre}» ya tiene cotizaciones: elimínelas antes de cambiar ${que}`,
  });

const itemCubierto = (nombre: string) =>
  new ConflictException({
    codigo: 'ITEM_CUBIERTO',
    message: `El paquete «${nombre}» tiene ítems con una orden registrada: no se puede quitar ni dejar de cotizar`,
  });

/**
 * Paquetes de procura (plan 13): armar el agrupamiento del Meta aprobado y leer su resumen y sus hojas. Toda escritura bloquea el
 * presupuesto (`FOR UPDATE`), exige que esté aprobado y arma la respuesta **después del commit**.
 */
@Injectable()
export class PaquetesHandler {
  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly sql: AlmacenSql,
    private readonly envios: EnviosHandler,
  ) {}

  // ---------------------------------------------------------------- lectura

  async resumen(idPresupuesto: number): Promise<ResumenProcuraDto> {
    const ppto = await leerPresupuesto(this.sql, idPresupuesto);
    return this.armar(ppto, await this.datos(ppto));
  }

  async hojas(idPresupuesto: number): Promise<HojasProcuraDto> {
    const ppto = await leerPresupuesto(this.sql, idPresupuesto);
    const q = sqlTag(this.sql);
    const [cabecera] = await q.rows<{ proyecto: string | null; centro_costo: string | null }>({ proyecto: TN, centro_costo: TN })`
      SELECT p."Proyecto"::text AS proyecto, cc.centro_costo::text AS centro_costo
        FROM "ppto_Principal" p LEFT JOIN "CentroCostos" cc ON cc.id = p.id_centro_costo WHERE p.id = ${ppto.id}::int`;
    const datos = await this.datos(ppto);
    const resumen = this.armar(ppto, datos);
    const conCantidad = datos.items.filter((i) => i.cantidad > 0);
    return {
      id: ppto.id,
      id_presupuesto: ppto.codigo,
      proyecto: cabecera?.proyecto ?? null,
      centro_costo: cabecera?.centro_costo ?? null,
      paquetes: resumen.paquetes.map((p) => ({
        id: p.id,
        codigo: p.codigo,
        nombre: p.nombre,
        modalidad: p.modalidad,
        observacion: p.observacion,
        items: p.items,
        meta_sin_igv: p.meta_sin_igv,
        meta_con_igv: p.meta_con_igv,
        detalle: conCantidad.filter((i) => i.idPaquete === p.id).map(itemDto),
      })),
      sin_paquete: conCantidad.filter((i) => i.idPaquete === null).map(itemDto),
      totales: resumen.totales,
    };
  }

  async items(idPresupuesto: number, filtro: FiltroItemsDto): Promise<ItemProcuraDto[]> {
    const ppto = await leerPresupuesto(this.sql, idPresupuesto);
    const { items } = await this.datos(ppto);
    const texto = (filtro.q ?? '').trim().toUpperCase();
    return items
      .filter(
        (i) =>
          (filtro.id_fase === undefined || i.idFase === filtro.id_fase) &&
          (filtro.id_subfase === undefined || i.idSubfase === filtro.id_subfase) &&
          (filtro.id_categoria === undefined || i.idCategoria === filtro.id_categoria) &&
          (filtro.id_paquete === undefined || (i.idPaquete ?? 0) === filtro.id_paquete) &&
          (texto === '' || [i.codigo, i.descripcion, i.categoria, i.subfase].some((c) => c.toUpperCase().includes(texto))),
      )
      .map(itemDto);
  }

  /**
   * Presupuestos no anulados (plan 14, RC-09). Los aprobados traen el avance de sus paquetes; los demás, solo su Meta (todavía no se
   * cotizan). Con `estado`, solo los que tienen algún paquete así; con `estadoPpto`, solo los de ese estado.
   */
  async bandeja(estado?: EstadoPaquete, estadoPpto?: EstadoBandeja): Promise<BandejaProcuraDto[]> {
    const q = sqlTag(this.sql);
    const filtro = estadoPpto ?? '';
    const presupuestos = await q.rows<{
      id: number;
      codigo: string;
      estado: string;
      meta: string;
      proyecto: string | null;
      id_centro_costo: number | null;
      centro_costo: string | null;
    }>({ id: I, codigo: T, estado: T, meta: T, proyecto: TN, id_centro_costo: IN, centro_costo: TN })`
      SELECT p.id, p."IdPresupuesto"::text AS codigo, p.estado_ppto::text AS estado,
             COALESCE(p."CostoDirectoMeta", p."CostoDirecto", 0)::text AS meta, p."Proyecto"::text AS proyecto, p.id_centro_costo,
             cc.centro_costo::text AS centro_costo
        FROM "ppto_Principal" p LEFT JOIN "CentroCostos" cc ON cc.id = p.id_centro_costo
       WHERE p.estado_ppto <> 'ANULADO' AND p."IdPresupuesto" IS NOT NULL
         AND (${filtro}::text = '' OR p.estado_ppto::text = ${filtro}::text)
       ORDER BY p.id DESC`;
    // Solo los aprobados tienen avance: así no se leen los ítems de los que todavía se están armando.
    const aprobados = presupuestos.filter((p) => esAprobado(p.estado));
    const datos = await cargarProcura(this.sql, aprobados);
    for (const p of aprobados) {
      const d = datos.get(p.id);
      if (d) await this.conProgresoDeEnvios(d, p.id_centro_costo);
    }
    return presupuestos.flatMap((p) => {
      const d = datos.get(p.id);
      const resumen = d ? armarResumen(d.paquetes, d.items, d.metaPresupuesto) : null;
      if (estado && !resumen?.paquetes.some((x) => x.estado === estado)) return [];
      const porEstado: Record<string, number> = {};
      for (const x of resumen?.paquetes ?? []) porEstado[x.estado] = (porEstado[x.estado] ?? 0) + 1;
      return [
        {
          id: p.id,
          id_presupuesto: p.codigo,
          proyecto: p.proyecto,
          id_centro_costo: p.id_centro_costo,
          centro_costo: p.centro_costo,
          estado_ppto: p.estado as EstadoBandeja,
          abierto: resumen !== null,
          meta_sin_igv: resumen ? resumen.totales.meta_sin_igv : Number(p.meta),
          adjudicado: resumen ? resumen.totales.adjudicado : null,
          paquetes: resumen?.paquetes.length ?? 0,
          por_estado: porEstado,
          items_sin_paquete: resumen?.sin_paquete.items ?? 0,
        },
      ];
    });
  }

  // -------------------------------------------------------------- escritura

  async generar(idPresupuesto: number, user?: AuthUser): Promise<GenerarPaquetesResponseDto> {
    const r = await this.escribir(idPresupuesto, (tx, ppto) => generarPaquetes(this.sql, tx, ppto, user?.usuario ?? 'SISTEMA'));
    return { ...r.resumen, ...r.resultado };
  }

  /** Paquete nuevo: vacío, con los ítems elegidos (partir) o con los de una subpartida. */
  async crear(idPresupuesto: number, dto: CreatePaqueteDto, user?: AuthUser): Promise<PaqueteCreadoResponseDto> {
    if (dto.id_detalle_categoria !== undefined && dto.ids_item !== undefined) {
      throw new BadRequestException('Envíe ids_item o id_detalle_categoria, no los dos');
    }
    const r = await this.escribir(idPresupuesto, async (tx, ppto) => {
      const datos = await this.datos(ppto, tx);
      let ids = dto.ids_item ?? [];
      let nombre = dto.nombre?.trim() ?? '';
      if (dto.id_detalle_categoria !== undefined) {
        const sub = await subpartidaPresupuesto(this.sql, ppto.codigo, dto.id_detalle_categoria, tx);
        ids = datos.items.filter((i) => i.idSubfase === sub.id).map((i) => i.id);
        nombre ||= sub.nombre.toUpperCase().slice(0, 120);
      }
      if (!nombre) throw new BadRequestException('El nombre del paquete es obligatorio');
      const elegidos = this.itemsDe(datos, ids);
      const modalidad: Modalidad = dto.modalidad ?? 'COTIZA';
      if (dto.id_area !== undefined && modalidad !== 'OTRA_AREA') throw new BadRequestException('id_area solo se indica con modalidad OTRA_AREA');
      await this.exigirReferencias(tx, dto.id_area ?? null, dto.id_categoria ?? null);

      const mueven = this.movimiento(datos, elegidos, { id: -1, nombre, conCotizaciones: false });
      const principal = [...elegidos].sort((a, b) => b.totalMeta - a.totalMeta || a.id - b.id)[0];
      const idPaquete = await insertarPaquete(this.sql, tx, {
        idPresupuesto: ppto.id,
        codigo: siguienteCodigo(datos.paquetes.map((p) => p.codigo)),
        nombre,
        idCategoria: dto.id_categoria ?? principal?.idCategoria ?? null,
        orden: datos.paquetes.reduce((m, p) => Math.max(m, p.orden), 0) + 1,
        usuario: user?.usuario ?? 'SISTEMA',
        modalidad,
        idArea: dto.id_area ?? null,
        observacion: dto.observacion ?? null,
      });
      await asignarItems(this.sql, tx, idPaquete, mueven);
      return idPaquete;
    });
    return { ...r.resumen, id_paquete: r.resultado };
  }

  async actualizar(idPresupuesto: number, idPaquete: number, dto: UpdatePaqueteDto): Promise<ResumenProcuraDto> {
    const r = await this.escribir(idPresupuesto, async (tx, ppto) => {
      const datos = await this.datos(ppto, tx);
      const p = this.paquete(datos, idPaquete);
      const modalidad = dto.modalidad ?? p.modalidad;
      if (modalidad !== p.modalidad && modalidad !== 'COTIZA') {
        if (p.cotizaciones.length > 0) throw conCotizaciones(p.nombre);
        if (datos.items.some((i) => i.idPaquete === p.id && i.cubierto)) throw itemCubierto(p.nombre);
      }
      if (dto.id_area !== undefined && dto.id_area !== null && modalidad !== 'OTRA_AREA') {
        throw new BadRequestException('id_area solo se indica con modalidad OTRA_AREA');
      }
      const pagoSimple = dto.pago_simple ?? p.pagoSimple;
      // Plan 16 (RN-25): las cotizaciones ya guardaron sus condiciones.
      if (pagoSimple !== p.pagoSimple && p.cotizaciones.length > 0) throw conCotizaciones(p.nombre, 'su pago simple');
      const idArea = modalidad !== 'OTRA_AREA' ? null : dto.id_area !== undefined ? dto.id_area : p.idArea;
      const idCategoria = dto.id_categoria !== undefined ? dto.id_categoria : p.idCategoria;
      await this.exigirReferencias(tx, idArea, idCategoria);
      const observacion = dto.observacion !== undefined ? (dto.observacion ?? '').trim() : (p.observacion ?? '');
      await sqlTag(this.sql).run(tx)`
        UPDATE ppto_paquete
           SET nombre = ${dto.nombre?.trim() || p.nombre}::text, modalidad = ${modalidad}::text, id_area = NULLIF(${idArea ?? 0}::int, 0),
               id_categoria = NULLIF(${idCategoria ?? 0}::int, 0), observacion = NULLIF(${observacion}::text, ''),
               orden = ${dto.orden ?? p.orden}::int, pago_simple = ${pagoSimple}::boolean, updated_at = now()
         WHERE id = ${p.id}::int`;
    });
    return r.resumen;
  }

  /** Mueve ítems en lote a un paquete o a «Sin paquete». */
  async asignar(idPresupuesto: number, dto: AsignarItemsDto): Promise<ResumenProcuraDto> {
    const r = await this.escribir(idPresupuesto, async (tx, ppto) => {
      const datos = await this.datos(ppto, tx);
      let destino: PaqueteDestino | null = null;
      if (dto.id_paquete !== null) {
        const p = datos.paquetes.find((x) => x.id === dto.id_paquete);
        if (!p) throw new BadRequestException(`El paquete ${dto.id_paquete} no es del presupuesto`);
        destino = { id: p.id, nombre: p.nombre, conCotizaciones: p.cotizaciones.length > 0 };
      }
      await asignarItems(this.sql, tx, destino?.id ?? null, this.movimiento(datos, this.itemsDe(datos, dto.ids_item), destino));
    });
    return r.resumen;
  }

  /**
   * Los ítems de los paquetes de origen pasan al destino y los que quedan vacíos se eliminan. El destino toma los nombres unidos y el
   * tipo de servicio elegido (plan 16, RN-01 a RN-05).
   */
  async unir(idPresupuesto: number, idPaquete: number, dto: UnirPaqueteDto): Promise<PaquetesUnidosResponseDto> {
    const r = await this.escribir(idPresupuesto, async (tx, ppto) => {
      const datos = await this.datos(ppto, tx);
      const primero = this.paquete(datos, idPaquete);
      const otro = (id: number): PaqueteProcura => {
        const p = datos.paquetes.find((x) => x.id === id);
        if (!p) throw new BadRequestException(`El paquete ${id} no es del presupuesto`);
        return p;
      };
      const destino = otro(dto.id_paquete_destino);
      const origenes = [...new Set([primero.id, ...(dto.ids_origen ?? [])])].map(otro);
      if (origenes.some((p) => p.id === destino.id)) throw new BadRequestException('Un paquete no se puede unir consigo mismo');
      const unidos = [destino, ...origenes];
      for (const p of unidos) if (p.cotizaciones.length > 0) throw conCotizaciones(p.nombre);
      for (const p of unidos) await this.exigirSinAvance(tx, p);
      if (dto.id_categoria !== undefined && !unidos.some((p) => p.idCategoria === dto.id_categoria)) {
        throw new BadRequestException({ codigo: 'CATEGORIA_INVALIDA', message: 'El tipo de servicio debe ser el de alguno de los paquetes que se unen' });
      }

      const ids = new Set(origenes.map((p) => p.id));
      const suyos = datos.items.filter((i) => i.idPaquete !== null && ids.has(i.idPaquete));
      await asignarItems(this.sql, tx, destino.id, this.movimiento(datos, suyos, { id: destino.id, nombre: destino.nombre, conCotizaciones: false }));
      for (const p of origenes) {
        // Plan 23: lo que caja chica y las órdenes registradas a mano ya cargaron al paquete que desaparece pasa al que queda.
        await sqlTag(this.sql).run(tx)`UPDATE "documentosOrigen" SET id_ppto_paquete = ${destino.id}::int WHERE id_ppto_paquete = ${p.id}::int`;
        await sqlTag(this.sql).run(tx)`UPDATE caja_gasto_reparto SET id_ppto_paquete = ${destino.id}::int WHERE id_ppto_paquete = ${p.id}::int`;
        await this.borrar(tx, p.id);
      }

      const { nombre, recortado } = nombreUnion(unidos.map((p) => p.nombre));
      const idCategoria = dto.id_categoria ?? destino.idCategoria;
      await sqlTag(this.sql).run(tx)`
        UPDATE ppto_paquete SET nombre = ${nombre}::text, id_categoria = NULLIF(${idCategoria ?? 0}::int, 0), updated_at = now()
         WHERE id = ${destino.id}::int`;
      return recortado;
    });
    return { ...r.resumen, nombre_recortado: r.resultado };
  }

  async eliminar(idPresupuesto: number, idPaquete: number): Promise<ResumenProcuraDto> {
    const r = await this.escribir(idPresupuesto, async (tx, ppto) => {
      const datos = await this.datos(ppto, tx);
      const p = this.paquete(datos, idPaquete);
      if (p.cotizaciones.length > 0) throw conCotizaciones(p.nombre);
      if (datos.items.some((i) => i.idPaquete === p.id && i.cubierto)) throw itemCubierto(p.nombre);
      await this.exigirSinAvance(tx, p);
      await this.exigirSinGastos(tx, p);
      await this.borrar(tx, p.id); // sus ítems quedan «Sin paquete» (FK ON DELETE SET NULL)
    });
    return r.resumen;
  }

  // ---------------------------------------------------------------- privado

  private async datos(ppto: PresupuestoBloqueado, tx?: Tx): Promise<DatosProcura> {
    const datos = (await cargarProcura(this.sql, [ppto], tx)).get(ppto.id);
    if (!datos) throw new NotFoundException(`Presupuesto ${ppto.id} no encontrado`);
    await this.conProgresoDeEnvios(datos, ppto.id_centro_costo);
    return datos;
  }

  /** Plan 20 (RN-43): un paquete «Por envíos» muestra cuántos envíos de la obra están atendidos. */
  private async conProgresoDeEnvios(datos: DatosProcura, idCentroCosto: number | null): Promise<void> {
    const porEnvios = datos.paquetes.filter((p) => p.modalidad === 'ENVIOS');
    if (porEnvios.length === 0) return;
    const progreso = idCentroCosto === null ? { total: 0, atendidos: 0 } : await this.envios.progreso(idCentroCosto);
    for (const p of porEnvios) p.envios = progreso;
  }

  private armar(ppto: PresupuestoBloqueado, datos: DatosProcura): ResumenProcuraDto {
    const resumen = armarResumen(datos.paquetes, datos.items, datos.metaPresupuesto);
    const porId = new Map<number, PaqueteProcura>(datos.paquetes.map((p) => [p.id, p]));
    return {
      id: ppto.id,
      id_presupuesto: ppto.codigo,
      estado_ppto: ppto.estado,
      editable: ppto.estado === 'APROBADO',
      paquetes: resumen.paquetes.map((fila) => {
        const p = porId.get(fila.id)!;
        const proveedores = datos.items.filter((i) => i.idPaquete === p.id && i.proveedor !== null).map((i) => i.proveedor as string);
        return {
          ...fila,
          categoria: p.categoria,
          pago_simple: p.pagoSimple,
          id_area: p.idArea,
          area: p.area,
          ofertas: p.cotizaciones.map((c) => ({ id: c.id, id_proveedor: c.idProveedor, proveedor: c.proveedor, desactualizada: c.desactualizada })),
          propuesta: p.propuesta,
          orden_interna: p.ordenInterna,
          observacion_jefe: p.observacionJefe,
          confirmacion: p.confirmacion,
          proveedores: [...new Set(proveedores)],
        };
      }),
      sin_paquete: resumen.sin_paquete,
      totales: resumen.totales,
      avance: resumen.avance,
      conciliacion: resumen.conciliacion,
    };
  }

  private async escribir<T>(
    idPresupuesto: number,
    trabajo: (tx: Tx, ppto: PresupuestoBloqueado) => Promise<T>,
  ): Promise<{ resumen: ResumenProcuraDto; resultado: T }> {
    const resultado = await this.db.transaction(async (tx) => {
      const ppto = await bloquearPresupuesto(this.sql, tx, idPresupuesto);
      exigirPresupuestoAprobado(ppto.estado);
      return trabajo(tx, ppto);
    });
    return { resumen: await this.resumen(idPresupuesto), resultado };
  }

  private paquete(datos: DatosProcura, idPaquete: number): PaqueteProcura {
    const p = datos.paquetes.find((x) => x.id === idPaquete);
    if (!p) throw new NotFoundException(`Paquete ${idPaquete} no encontrado en el presupuesto`);
    return p;
  }

  private itemsDe(datos: DatosProcura, ids: readonly number[]): ItemProcura[] {
    const porId = new Map(datos.items.map((i) => [i.id, i]));
    const unicos = [...new Set(ids)];
    const ajenos = unicos.filter((id) => !porId.has(id));
    if (ajenos.length > 0) throw new BadRequestException(`Ítems que no son del presupuesto: ${ajenos.slice(0, 10).join(', ')}`);
    return unicos.map((id) => porId.get(id)!);
  }

  /** Aplica las reglas de movimiento y devuelve los ítems que cambian de paquete. */
  private movimiento(datos: DatosProcura, items: readonly ItemProcura[], destino: PaqueteDestino | null): number[] {
    const paquetes = new Map(datos.paquetes.map((p) => [p.id, { id: p.id, nombre: p.nombre, conCotizaciones: p.cotizaciones.length > 0 }]));
    return validarMovimiento(
      items.map((i) => ({ id: i.id, etiqueta: i.codigo, idPaquete: i.idPaquete, cubierto: i.cubierto })),
      paquetes,
      destino,
    );
  }

  private async exigirReferencias(tx: Tx, idArea: number | null, idCategoria: number | null): Promise<void> {
    const q = sqlTag(this.sql);
    if (idArea !== null) {
      const [a] = await q.rows<{ id: number }>({ id: I }, tx)`SELECT id FROM area WHERE id = ${idArea}::int`;
      if (!a) throw new BadRequestException(`El área ${idArea} no existe`);
    }
    if (idCategoria !== null) {
      const [c] = await q.rows<{ id: number }>({ id: I }, tx)`SELECT id FROM categoria WHERE id = ${idCategoria}::int`;
      if (!c) throw new BadRequestException(`La categoría ${idCategoria} no existe`);
    }
  }

  /** Plan 15 (RN-15): el avance registrado por Operaciones no se pierde borrando o uniendo su paquete. */
  private async exigirSinAvance(tx: Tx, paquete: PaqueteProcura): Promise<void> {
    const [fila] = await sqlTag(this.sql).rows<{ id: number }>({ id: I }, tx)`SELECT id FROM obra_paquete_semana WHERE id_paquete = ${paquete.id}::int LIMIT 1`;
    if (fila) {
      throw new ConflictException({
        codigo: 'PAQUETE_CON_AVANCE',
        message: `El paquete «${paquete.nombre}» tiene avance de obra registrado: bórrelo en el control de avance de la obra antes de eliminar o unir el paquete`,
      });
    }
  }

  /** Plan 23: un paquete con gastos de caja chica u órdenes vigentes no se elimina; al unirlo, pasan al otro. */
  private async exigirSinGastos(tx: Tx, paquete: { id: number; nombre: string }): Promise<void> {
    const [fila] = await sqlTag(this.sql).rows<{ id: number }>({ id: I }, tx)`
      SELECT id FROM caja_gasto_reparto WHERE id_ppto_paquete = ${paquete.id}::int
      UNION ALL SELECT id FROM "documentosOrigen" WHERE id_ppto_paquete = ${paquete.id}::int AND estado::text <> 'ANULADO' LIMIT 1`;
    if (fila) {
      throw new ConflictException({
        codigo: 'PAQUETE_CON_GASTOS',
        message: `El paquete «${paquete.nombre}» tiene gastos de caja chica u órdenes: únalo a otro paquete en lugar de eliminarlo`,
      });
    }
  }

  private async borrar(tx: Tx, idPaquete: number): Promise<void> {
    await sqlTag(this.sql).run(tx)`DELETE FROM ppto_paquete WHERE id = ${idPaquete}::int`;
  }
}
