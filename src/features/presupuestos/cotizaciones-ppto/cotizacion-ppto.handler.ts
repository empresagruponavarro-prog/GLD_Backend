import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { AuthUser } from '../../../platform/auth/jwt/auth-user.js';
import { DB, type Database } from '../../../prisma/prisma.module.js';
import { AlmacenSql, B, I, IN, T, TN, sqlTag, type Tx } from '../../almacen/shared/almacen-sql.js';
import { InventarioLedger } from '../../almacen/shared/inventario-ledger.js';
import { preciosOferta, totalesCotizacion } from '../../requerimientos/shared/precios-oferta.js';
import { claveMoneda, tcVigente } from '../../tesoreria/shared/tipo-cambio.js';
import { esSoles, IGV_PCT, redondear } from '../../tesoreria/shared/tributos.js';
import { itemsConMetrado } from '../detalle-items/metrado-item.js';
import { exigirPresupuestoAprobado } from '../procura/shared/estado-paquete.js';
import {
  CreatePptoCotizacionDto,
  PptoCotizacionLineaResponseDto,
  PptoCotizacionResponseDto,
  PptoCuadroComparativoDto,
  PptoCuadroLineaDto,
  PptoCuadroProveedorDto,
  UpdatePptoCotizacionDto,
} from './cotizacion-ppto.dto.js';
import { ADELANTO_PAGO_SIMPLE, CONDICIONES_PAGO_SIMPLE, condicionesSugeridas } from './condiciones-sugeridas.js';
import { cantidadCompleta, validarLineasCotizacion } from './adjudicacion.js';
import {
  bloquearPresupuesto,
  compromisosDeItems,
  itemsCubiertos,
  itemsDePaquete,
  leerPresupuesto,
  paquetePresupuesto,
  type CompromisoItem,
  type PaquetePresupuesto,
  type PresupuestoBloqueado,
} from './contexto-ppto.js';
import { ReprorrateoService } from './reprorrateo.service.js';

const f2 = (n: number) => redondear(n, 2).toFixed(2);
const f4 = (n: number) => redondear(n, 4).toFixed(4);

interface CabeceraRow {
  id: number;
  numero: string;
  id_presupuesto: number;
  id_paquete: number | null;
  paquete: string | null;
  es_propuesta: boolean;
  id_detalle_fase: number | null;
  fase: string | null;
  id_detalle_categoria: number | null;
  subpartida: string | null;
  total_global: string | null;
  prorrateada: boolean;
  id_proveedor: number;
  proveedor: string | null;
  fecha: string;
  referencia: string | null;
  moneda_id: string;
  moneda_simbolo: string | null;
  incluye_igv: boolean;
  afecto_igv: boolean;
  forma_pago: string;
  dias_credito: number;
  adelanto_porcentaje: string | null;
  garantia_porcentaje: string | null;
  numero_valorizaciones: number | null;
  meses_garantia: number | null;
  tarifa_hora: string | null;
  medio_pago: string | null;
  plazo_entrega_dias: number | null;
  validez_dias: number | null;
  garantia: string | null;
  condiciones: string | null;
  archivo_url: string | null;
  registrado_por: string | null;
}

const CAB_SPEC = {
  id: I,
  numero: T,
  id_presupuesto: I,
  id_paquete: IN,
  paquete: TN,
  es_propuesta: B,
  id_detalle_fase: IN,
  fase: TN,
  id_detalle_categoria: IN,
  subpartida: TN,
  total_global: TN,
  prorrateada: B,
  id_proveedor: I,
  proveedor: TN,
  fecha: T,
  referencia: TN,
  moneda_id: T,
  moneda_simbolo: TN,
  incluye_igv: B,
  afecto_igv: B,
  forma_pago: T,
  dias_credito: I,
  adelanto_porcentaje: TN,
  garantia_porcentaje: TN,
  numero_valorizaciones: IN,
  meses_garantia: IN,
  tarifa_hora: TN,
  medio_pago: TN,
  plazo_entrega_dias: IN,
  validez_dias: IN,
  garantia: TN,
  condiciones: TN,
  archivo_url: TN,
  registrado_por: TN,
} as const;

interface LineaRow {
  id: number;
  id_cotizacion: number;
  id_ppto_item: number;
  numero_item: string | null;
  id_subfase: number;
  subfase: string;
  codigo: string;
  descripcion: string;
  unidad: string;
  cotiza: boolean;
  cantidad: string;
  cantidad_item: string;
  precio_unitario: string;
  plazo_entrega_dias: number | null;
  marca_modelo: string | null;
  observaciones: string | null;
  adjudicada: boolean;
}

const LINEA_SPEC = {
  id: I,
  id_cotizacion: I,
  id_ppto_item: I,
  numero_item: TN,
  id_subfase: I,
  subfase: T,
  codigo: T,
  descripcion: T,
  unidad: T,
  cotiza: B,
  cantidad: T,
  cantidad_item: T,
  precio_unitario: T,
  plazo_entrega_dias: IN,
  marca_modelo: TN,
  observaciones: TN,
  adjudicada: B,
} as const;

type Cotizacion = PptoCotizacionResponseDto;

/** Filtros de lectura; 0 o sin valor = sin filtrar. */
export interface FiltroCotizaciones {
  idPaquete?: number;
  idFase?: number;
  idSubpartida?: number;
  idCot?: number;
}

/** Lo que hace falta del total de una cotización: el monto escrito o un % sobre el Meta del paquete. */
interface TotalPedido {
  total?: string;
  porcentaje_meta?: number;
  moneda_id: string;
  moneda_simbolo: string | null;
  incluye_igv: boolean;
  afecto_igv: boolean;
}

/**
 * Cotizaciones de proveedores por paquete de procura sobre el presupuesto aprobado (plan 13, RN-12). El proveedor da UN total por
 * todo el paquete (o un % del Meta) y el sistema lo prorratea entre sus ítems según el costo Meta: la cotización guarda una línea por
 * ítem (calculada), así el FUR, las órdenes y el Adjudicado siguen trabajando por ítem. Una cotización por (paquete, proveedor). Elegir
 * al ganador es la propuesta y la confirmación del paquete (`procura/`). Toda escritura bloquea el presupuesto (`FOR UPDATE`) y la
 * respuesta se arma **después del commit**.
 */
@Injectable()
export class CotizacionPptoHandler {
  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly sql: AlmacenSql,
    private readonly ledger: InventarioLedger,
    private readonly reprorrateo: ReprorrateoService,
  ) {}

  // ---------------------------------------------------------------- lectura

  async list(idPresupuesto: number, filtro: Omit<FiltroCotizaciones, 'idCot'> = {}): Promise<Cotizacion[]> {
    const ppto = await leerPresupuesto(this.sql, idPresupuesto);
    return this.cargar(ppto, filtro);
  }

  /** El número que tocaría a la próxima cotización: solo referencia, se asigna al guardar (plan 16, RN-10). */
  async siguienteNumero(idPresupuesto: number): Promise<{ numero: string; referencial: boolean }> {
    await leerPresupuesto(this.sql, idPresupuesto);
    return { numero: await this.ledger.proximoNumeroAnual('COT'), referencial: true };
  }

  async getById(idPresupuesto: number, id: number): Promise<Cotizacion> {
    const ppto = await leerPresupuesto(this.sql, idPresupuesto);
    const [cot] = await this.cargar(ppto, { idCot: id });
    if (!cot) throw new NotFoundException(`Cotización ${id} no encontrada en el presupuesto ${idPresupuesto}`);
    return cot;
  }

  /** Un total por proveedor y su desglose por ítem para elegir al ganador del paquete; no sugiere ninguno. */
  async cuadroComparativo(idPresupuesto: number, idPaquete: number): Promise<PptoCuadroComparativoDto> {
    const ppto = await leerPresupuesto(this.sql, idPresupuesto);
    const paquete = await paquetePresupuesto(this.sql, ppto.id, idPaquete);
    const items = await itemsDePaquete(this.sql, ppto.codigo, paquete.id);
    const cotizaciones = await this.cargar(ppto, { idPaquete: paquete.id });
    const compromisos = await compromisosDeItems(
      this.sql,
      items.map((i) => i.id),
    );
    const cubiertos = await itemsCubiertos(this.sql, ppto.codigo, items);
    const conMetrado = await itemsConMetrado(
      this.sql,
      items.map((i) => i.id),
    );

    // Ganadores: `id_cot_detalle` -> cotización dueña de esa línea.
    const cotDeLinea = new Map<number, number>();
    for (const c of cotizaciones) for (const l of c.lineas) cotDeLinea.set(l.id, c.id);
    const ganados = new Map<number, number>();

    const lineas: PptoCuadroLineaDto[] = items.map((i) => {
      const cant = Number(i.cantidad);
      const ofertas = cotizaciones.flatMap((c) =>
        c.lineas
          .filter((x) => x.id_ppto_item === i.id)
          .map((x) => ({
            id_cotizacion: c.id,
            id_cot_detalle: x.id,
            cotiza: x.cotiza,
            cantidad: x.cantidad,
            precio_sin_igv: x.precio_sin_igv,
            precio_con_igv: x.precio_con_igv,
            subtotal_sin_igv: x.subtotal_sin_igv,
            plazo_entrega_dias: x.plazo_entrega_dias ?? c.plazo_entrega_dias,
            cantidad_completa: x.cotiza && cantidadCompleta(Number(x.cantidad), cant),
          })),
      );
      const ganadora = ofertas.find((o) => o.id_cot_detalle === i.id_cot_detalle_ganadora);
      const idCotizacionGanadora = i.id_cot_detalle_ganadora === null ? null : (cotDeLinea.get(i.id_cot_detalle_ganadora) ?? null);
      if (idCotizacionGanadora !== null) ganados.set(idCotizacionGanadora, (ganados.get(idCotizacionGanadora) ?? 0) + 1);
      const compromiso = compromisos.get(i.id);
      return {
        id_ppto_item: i.id,
        numero_item: i.numero,
        id_subfase: i.id_subfase,
        subfase: i.subfase,
        codigo: i.codigo,
        descripcion: i.descripcion,
        unidad: i.unidad,
        tipo_producto: i.tipo_producto,
        cantidad: i.cantidad,
        costo_unitario_meta: i.costo_unitario,
        costo_total_meta: i.costo_total,
        id_cot_detalle_ganadora: i.id_cot_detalle_ganadora,
        id_cotizacion_ganadora: idCotizacionGanadora,
        adjudicado_por: i.adjudicado_por,
        fecha_adjudicacion: i.fecha_adjudicacion,
        comentario_adjudicacion: i.comentario_adjudicacion,
        cantidad_distinta: ganadora !== undefined && !cantidadCompleta(Number(ganadora.cantidad), cant),
        cubierto: cubiertos.has(i.id),
        tiene_metrado: conMetrado.has(i.id),
        compromiso: compromiso ? aCompromisoDto(compromiso) : null,
        ofertas,
      };
    });

    // El ganador del paquete es la cotización que más ítems gana.
    let idGanadora: number | null = null;
    for (const [idCot, n] of ganados) if (idGanadora === null || n > (ganados.get(idGanadora) ?? 0)) idGanadora = idCot;

    const proveedores: PptoCuadroProveedorDto[] = [];
    for (const c of cotizaciones) {
      let totalSoles: string | null = null;
      let tcUsado: string | null = null;
      if (esSoles(c.moneda_id, c.moneda_simbolo)) {
        totalSoles = c.total;
      } else {
        const tc = await tcVigente(this.sql, claveMoneda(c.moneda_id, c.moneda_simbolo), c.fecha);
        if (tc) {
          tcUsado = tc.venta;
          totalSoles = f2(Number(c.total) * Number(tc.venta));
        }
      }
      proveedores.push({
        id_cotizacion: c.id,
        numero: c.numero,
        id_proveedor: c.id_proveedor,
        proveedor: c.proveedor,
        moneda_id: c.moneda_id,
        moneda_simbolo: c.moneda_simbolo,
        forma_pago: c.forma_pago,
        dias_credito: c.dias_credito,
        adelanto_porcentaje: c.adelanto_porcentaje,
        garantia_porcentaje: c.garantia_porcentaje,
        numero_valorizaciones: c.numero_valorizaciones,
        meses_garantia: c.meses_garantia,
        tarifa_hora: c.tarifa_hora,
        medio_pago: c.medio_pago,
        plazo_entrega_dias: c.plazo_entrega_dias,
        validez_dias: c.validez_dias,
        garantia: c.garantia,
        condiciones: c.condiciones,
        afecto_igv: c.afecto_igv,
        incluye_igv: c.incluye_igv,
        total_sin_igv: c.total_sin_igv,
        igv: c.igv,
        total: c.total,
        total_soles: totalSoles,
        tc_usado: tcUsado,
        items_ganados: ganados.get(c.id) ?? 0,
        es_ganadora: idGanadora === c.id,
        es_propuesta: c.es_propuesta,
        total_global: c.total_global,
      });
    }

    return {
      id_presupuesto: ppto.id,
      codigo_presupuesto: ppto.codigo,
      estado: ppto.estado,
      id_paquete: paquete.id,
      paquete: paquete.nombre,
      meta_sin_igv: f2(items.reduce((a, i) => a + Number(i.costo_total), 0)),
      items_total: items.length,
      items_adjudicados: items.filter((i) => i.id_cot_detalle_ganadora !== null).length,
      id_cotizacion_ganadora: idGanadora,
      id_cotizacion_propuesta: paquete.id_cotizacion_propuesta,
      comentario_propuesta: paquete.id_cotizacion_propuesta === null ? null : paquete.comentario_propuesta,
      lineas,
      proveedores,
    };
  }

  /** Adelanto y garantía que se proponen según el tipo de servicio del paquete (R-02, RN-13). */
  async condicionesSugeridas(idPresupuesto: number, idPaquete: number) {
    const paquete = await paquetePresupuesto(this.sql, idPresupuesto, idPaquete);
    return condicionesSugeridas(this.sql, paquete.id);
  }

  // -------------------------------------------------------------- escritura

  async create(idPresupuesto: number, dto: CreatePptoCotizacionDto, user?: AuthUser): Promise<Cotizacion> {
    const quien = user?.usuario ?? 'SISTEMA';
    const id = await this.db.transaction(async (tx) => {
      const q = sqlTag(this.sql);
      const ppto = await bloquearPresupuesto(this.sql, tx, idPresupuesto);
      exigirPresupuestoAprobado(ppto.estado);
      await this.validarProveedor(tx, dto.id_proveedor);
      const paquete = await this.paqueteCotizable(tx, ppto, dto.id_paquete);
      const [dup] = await q.rows<{ id: number }>({ id: I }, tx)`
        SELECT id FROM ppto_cotizacion WHERE id_paquete = ${paquete.id}::int AND id_proveedor = ${dto.id_proveedor}::int`;
      if (dup) throw new ConflictException('Ese proveedor ya tiene una cotización en este paquete; edite la existente');
      const total = await this.totalDe(tx, ppto, paquete.id, {
        total: dto.total,
        porcentaje_meta: dto.porcentaje_meta,
        moneda_id: dto.moneda_id,
        moneda_simbolo: dto.moneda_simbolo ?? null,
        incluye_igv: dto.incluye_igv ?? false,
        afecto_igv: dto.afecto_igv ?? true,
      });
      if (total === null) throw new BadRequestException('Indique el total de la cotización o un porcentaje del Meta');
      const { items, lineas } = await this.reprorrateo.prorratear(tx, ppto, paquete.id, total);
      validarLineasCotizacion(lineas, items);

      // Plan 15 (RN-01): las condiciones que no se envían quedan guardadas con las del tipo de servicio del paquete.
      const sugeridas = await condicionesSugeridas(this.sql, paquete.id, tx);
      // Pago simple (plan 16): sus condiciones son fijas, lo que llegue en ellas se ignora.
      const pedidas = paquete.pago_simple ? CONDICIONES_PAGO_SIMPLE : dto;
      const garantiaPct = pedidas.garantia_porcentaje ?? sugeridas.garantia_porcentaje;
      const valorizaciones = pedidas.numero_valorizaciones ?? sugeridas.numero_valorizaciones;
      const mesesGarantia = pedidas.meses_garantia ?? sugeridas.meses_garantia;
      // Plan 20 (RN-01, RN-02): en pago simple, sin adelanto escrito queda el 100 %; si se escribe, se respeta (también 0).
      const adelanto = dto.adelanto_porcentaje ?? (paquete.pago_simple ? ADELANTO_PAGO_SIMPLE : undefined);

      const numero = await this.ledger.siguienteNumeroAnual(tx, 'COT');
      const [cot] = await q.rows<{ id: number }>({ id: I }, tx)`
        INSERT INTO ppto_cotizacion (numero, id_presupuesto, id_paquete, total_global, prorrateada, id_proveedor, fecha,
                                     referencia, moneda_id, moneda_simbolo, incluye_igv, afecto_igv, forma_pago, dias_credito, adelanto_porcentaje,
                                     medio_pago, plazo_entrega_dias, validez_dias, garantia, condiciones, archivo_url, registrado_por,
                                     garantia_porcentaje, numero_valorizaciones, meses_garantia, tarifa_hora)
        VALUES (${numero}::text, ${idPresupuesto}::int, ${paquete.id}::int, ${total}::numeric, true,
                ${dto.id_proveedor}::int, ${dto.fecha}::date,
                NULLIF(${dto.referencia ?? ''}::text, ''), ${dto.moneda_id}::text, NULLIF(${dto.moneda_simbolo ?? ''}::text, ''),
                ${dto.incluye_igv ?? false}::boolean, ${dto.afecto_igv ?? true}::boolean, ${dto.forma_pago}::text,
                ${dto.dias_credito ?? 0}::int, CASE WHEN ${adelanto !== undefined}::boolean THEN ${adelanto ?? '0'}::numeric END,
                NULLIF(${dto.medio_pago ?? ''}::text, ''), CASE WHEN ${dto.plazo_entrega_dias !== undefined}::boolean THEN ${dto.plazo_entrega_dias ?? 0}::int END,
                CASE WHEN ${dto.validez_dias !== undefined}::boolean THEN ${dto.validez_dias ?? 0}::int END,
                NULLIF(${dto.garantia ?? ''}::text, ''), NULLIF(${dto.condiciones ?? ''}::text, ''), NULLIF(${dto.archivo_url ?? ''}::text, ''),
                ${quien}::text, ${garantiaPct}::numeric, ${valorizaciones}::int, ${mesesGarantia}::int,
                CASE WHEN ${dto.tarifa_hora !== undefined && dto.tarifa_hora !== null}::boolean THEN ${dto.tarifa_hora ?? '0'}::numeric END)
        RETURNING id`;
      for (const l of lineas) await this.reprorrateo.insertarLinea(tx, cot.id, l);
      return cot.id;
    });
    return this.getById(idPresupuesto, id);
  }

  /** Editar la cotización; con `total` o `porcentaje_meta` se vuelve a prorratear con los ítems y el Meta de ahora. */
  async update(idPresupuesto: number, id: number, dto: UpdatePptoCotizacionDto): Promise<Cotizacion> {
    await this.db.transaction(async (tx) => {
      const q = sqlTag(this.sql);
      const ppto = await bloquearPresupuesto(this.sql, tx, idPresupuesto);
      exigirPresupuestoAprobado(ppto.estado);
      const actual = await this.modificable(tx, ppto, id, 'editar');
      if (actual.id_paquete === null) {
        throw new ConflictException('Esta cotización es de un modelo anterior (sin paquete): elimínela y regístrela de nuevo en un paquete');
      }
      const paquete = await this.paqueteCotizable(tx, ppto, actual.id_paquete);
      const conTotal = dto.total !== undefined || dto.porcentaje_meta !== undefined;
      if ((dto.incluye_igv !== undefined || dto.afecto_igv !== undefined) && !conTotal) {
        throw new BadRequestException('Al cambiar el IGV vuelva a enviar el total: cambia lo que significa');
      }
      if (dto.id_proveedor !== undefined && dto.id_proveedor !== actual.id_proveedor) {
        await this.validarProveedor(tx, dto.id_proveedor);
        const [dup] = await q.rows<{ id: number }>({ id: I }, tx)`
          SELECT id FROM ppto_cotizacion WHERE id_paquete = ${paquete.id}::int AND id_proveedor = ${dto.id_proveedor}::int`;
        if (dup) throw new ConflictException('Ese proveedor ya tiene una cotización en este paquete');
      }
      const total = await this.totalDe(tx, ppto, paquete.id, {
        total: dto.total,
        porcentaje_meta: dto.porcentaje_meta,
        moneda_id: dto.moneda_id ?? actual.moneda_id,
        moneda_simbolo: dto.moneda_simbolo ?? actual.moneda_simbolo,
        incluye_igv: dto.incluye_igv ?? actual.incluye_igv,
        afecto_igv: dto.afecto_igv ?? actual.afecto_igv,
      });
      const prorrateo = total === null ? null : await this.reprorrateo.prorratear(tx, ppto, paquete.id, total);
      if (prorrateo) validarLineasCotizacion(prorrateo.lineas, prorrateo.items);
      const condiciones: Pick<UpdatePptoCotizacionDto, 'garantia_porcentaje' | 'numero_valorizaciones' | 'meses_garantia'> = paquete.pago_simple
        ? CONDICIONES_PAGO_SIMPLE
        : dto;

      await q.run(tx)`
        UPDATE ppto_cotizacion SET
          id_proveedor = CASE WHEN ${dto.id_proveedor !== undefined}::boolean THEN ${dto.id_proveedor ?? 0}::int ELSE id_proveedor END,
          total_global = CASE WHEN ${total !== null}::boolean THEN ${total ?? '0'}::numeric ELSE total_global END,
          prorrateada = CASE WHEN ${total !== null}::boolean THEN true ELSE prorrateada END,
          fecha = CASE WHEN ${dto.fecha !== undefined}::boolean THEN ${dto.fecha ?? '1900-01-01'}::date ELSE fecha END,
          referencia = CASE WHEN ${dto.referencia !== undefined}::boolean THEN NULLIF(${dto.referencia ?? ''}::text, '') ELSE referencia END,
          moneda_id = CASE WHEN ${dto.moneda_id !== undefined}::boolean THEN ${dto.moneda_id ?? ''}::text ELSE moneda_id END,
          moneda_simbolo = CASE WHEN ${dto.moneda_simbolo !== undefined}::boolean THEN NULLIF(${dto.moneda_simbolo ?? ''}::text, '') ELSE moneda_simbolo END,
          incluye_igv = CASE WHEN ${dto.incluye_igv !== undefined}::boolean THEN ${dto.incluye_igv ?? false}::boolean ELSE incluye_igv END,
          afecto_igv = CASE WHEN ${dto.afecto_igv !== undefined}::boolean THEN ${dto.afecto_igv ?? true}::boolean ELSE afecto_igv END,
          forma_pago = CASE WHEN ${dto.forma_pago !== undefined}::boolean THEN ${dto.forma_pago ?? ''}::text ELSE forma_pago END,
          dias_credito = CASE WHEN ${dto.dias_credito !== undefined}::boolean THEN ${dto.dias_credito ?? 0}::int ELSE dias_credito END,
          adelanto_porcentaje = CASE WHEN ${dto.adelanto_porcentaje !== undefined}::boolean THEN ${dto.adelanto_porcentaje ?? '0'}::numeric ELSE adelanto_porcentaje END,
          garantia_porcentaje = CASE WHEN ${condiciones.garantia_porcentaje !== undefined}::boolean THEN ${condiciones.garantia_porcentaje ?? '0'}::numeric ELSE garantia_porcentaje END,
          numero_valorizaciones = CASE WHEN ${condiciones.numero_valorizaciones !== undefined}::boolean THEN ${condiciones.numero_valorizaciones ?? 1}::int ELSE numero_valorizaciones END,
          meses_garantia = CASE WHEN ${condiciones.meses_garantia !== undefined}::boolean THEN ${condiciones.meses_garantia ?? 0}::int ELSE meses_garantia END,
          tarifa_hora = CASE WHEN ${dto.tarifa_hora !== undefined}::boolean THEN (CASE WHEN ${dto.tarifa_hora !== null}::boolean THEN ${dto.tarifa_hora ?? '0'}::numeric END) ELSE tarifa_hora END,
          medio_pago = CASE WHEN ${dto.medio_pago !== undefined}::boolean THEN NULLIF(${dto.medio_pago ?? ''}::text, '') ELSE medio_pago END,
          plazo_entrega_dias = CASE WHEN ${dto.plazo_entrega_dias !== undefined}::boolean THEN ${dto.plazo_entrega_dias ?? 0}::int ELSE plazo_entrega_dias END,
          validez_dias = CASE WHEN ${dto.validez_dias !== undefined}::boolean THEN ${dto.validez_dias ?? 0}::int ELSE validez_dias END,
          garantia = CASE WHEN ${dto.garantia !== undefined}::boolean THEN NULLIF(${dto.garantia ?? ''}::text, '') ELSE garantia END,
          condiciones = CASE WHEN ${dto.condiciones !== undefined}::boolean THEN NULLIF(${dto.condiciones ?? ''}::text, '') ELSE condiciones END,
          archivo_url = CASE WHEN ${dto.archivo_url !== undefined}::boolean THEN NULLIF(${dto.archivo_url ?? ''}::text, '') ELSE archivo_url END
         WHERE id = ${id}::int`;

      if (prorrateo) await this.reprorrateo.reemplazarLineas(tx, id, prorrateo.lineas, prorrateo.items);
    });
    return this.getById(idPresupuesto, id);
  }

  async delete(idPresupuesto: number, id: number): Promise<{ deleted: boolean; id: number }> {
    await this.db.transaction(async (tx) => {
      const q = sqlTag(this.sql);
      const ppto = await bloquearPresupuesto(this.sql, tx, idPresupuesto);
      exigirPresupuestoAprobado(ppto.estado);
      await this.modificable(tx, ppto, id, 'eliminar');
      const lineas = await q.rows<{ id: number }>({ id: I }, tx)`SELECT id FROM ppto_cotizacion_detalle WHERE id_cotizacion = ${id}::int`;
      await this.reprorrateo.soltarGanadorDeLineas(
        tx,
        lineas.map((l) => l.id),
      );
      await q.run(tx)`DELETE FROM ppto_cotizacion WHERE id = ${id}::int`;
    });
    return { deleted: true, id };
  }

  // ---------------------------------------------------------------- privado

  private async validarProveedor(tx: Tx, idProveedor: number): Promise<void> {
    const q = sqlTag(this.sql);
    const [p] = await q.rows<{ ok: boolean }>({ ok: B }, tx)`
      SELECT ("tipoAnexo" = 'Proveedor') AS ok FROM anexos WHERE id = ${idProveedor}::int`;
    if (!p || !p.ok) throw new BadRequestException(`id_proveedor (${idProveedor}) no es un Anexo de tipo Proveedor`);
  }

  private async paqueteCotizable(tx: Tx, ppto: PresupuestoBloqueado, idPaquete: number): Promise<PaquetePresupuesto> {
    const paquete = await paquetePresupuesto(this.sql, ppto.id, idPaquete, tx);
    if (paquete.modalidad !== 'COTIZA') {
      throw new ConflictException({ codigo: 'PAQUETE_NO_COTIZA', message: `El paquete «${paquete.nombre}» no se cotiza (${paquete.modalidad})` });
    }
    return paquete;
  }

  /** La cotización, bloqueada, si se puede cambiar: no es la propuesta pendiente ni sostiene una orden registrada. */
  private async modificable(tx: Tx, ppto: PresupuestoBloqueado, id: number, accion: string) {
    const q = sqlTag(this.sql);
    const [cot] = await q.rows<{
      id: number; id_proveedor: number; id_paquete: number | null; moneda_id: string; moneda_simbolo: string | null;
      incluye_igv: boolean; afecto_igv: boolean; propuesta: boolean;
    }>({ id: I, id_proveedor: I, id_paquete: IN, moneda_id: T, moneda_simbolo: TN, incluye_igv: B, afecto_igv: B, propuesta: B }, tx)`
      SELECT c.id, c.id_proveedor, c.id_paquete, c.moneda_id::text AS moneda_id, c.moneda_simbolo::text AS moneda_simbolo, c.incluye_igv, c.afecto_igv,
             EXISTS (SELECT 1 FROM ppto_paquete pq WHERE pq.id_cotizacion_propuesta = c.id) AS propuesta
        FROM ppto_cotizacion c
       WHERE c.id = ${id}::int AND c.id_presupuesto = ${ppto.id}::int FOR UPDATE OF c`;
    if (!cot) throw new NotFoundException(`Cotización ${id} no encontrada en el presupuesto ${ppto.id}`);
    if (cot.propuesta) {
      throw new ConflictException({
        codigo: 'COTIZACION_PROPUESTA',
        message: `No se puede ${accion} la cotización propuesta: retire la propuesta o espere la respuesta del jefe de procura`,
      });
    }
    const { cubiertos, documentos } = await this.reprorrateo.ordenesQueSostiene(tx, ppto, id);
    if (cubiertos > 0) {
      throw new ConflictException(
        `No se puede ${accion} la cotización: sostiene ${cubiertos} ítem(s) con orden registrada (${documentos.join(', ')}). Anule la orden primero`,
      );
    }
    return cot;
  }

  /**
   * El total que se guarda: el escrito, o el que sale de aplicar el porcentaje al Meta de los ítems por cotizar (en la misma base de
   * IGV que declara la cotización). `null` si no se envió ninguno de los dos.
   */
  private async totalDe(tx: Tx, ppto: PresupuestoBloqueado, idPaquete: number, p: TotalPedido): Promise<string | null> {
    if (p.total !== undefined && p.porcentaje_meta !== undefined) throw new BadRequestException('Envíe el total o el porcentaje del Meta, no los dos');
    if (p.porcentaje_meta === undefined) return p.total ?? null;
    if (!esSoles(p.moneda_id, p.moneda_simbolo)) {
      throw new BadRequestException('El porcentaje del Meta solo se usa en cotizaciones en soles: escriba el total en su moneda');
    }
    const { todos, items } = await this.reprorrateo.itemsParaCotizar(tx, ppto, idPaquete);
    const meta = todos.filter((i) => items.has(i.id) && Number(i.cantidad) > 0).reduce((a, i) => a + Number(i.costo_total), 0);
    const sinIgv = meta * (1 + p.porcentaje_meta / 100);
    return f2(p.incluye_igv && p.afecto_igv ? sinIgv * (1 + IGV_PCT / 100) : sinIgv);
  }

  /** Cotizaciones (con sus líneas y totales) de un presupuesto, filtradas por paquete, fase, subpartida o cotización. */
  private async cargar(ppto: PresupuestoBloqueado, filtro: FiltroCotizaciones): Promise<Cotizacion[]> {
    const idPq = filtro.idPaquete ?? 0;
    const idFase = filtro.idFase ?? 0;
    const idSub = filtro.idSubpartida ?? 0;
    const idCot = filtro.idCot ?? 0;
    const q = sqlTag(this.sql);
    const cabeceras = await q.rows<CabeceraRow>(CAB_SPEC)`
      SELECT c.id, c.numero::text AS numero, c.id_presupuesto, c.id_paquete, pq.nombre::text AS paquete,
             COALESCE(pq.id_cotizacion_propuesta = c.id, false) AS es_propuesta, c.id_detalle_fase,
             COALESCE(m."FaseProyecto", f."IdpptoFase")::text AS fase,
             c.id_detalle_categoria,
             (SELECT fc."Descripcion" FROM "ppto_FasesCategorias" fc WHERE fc."IdpptoFaseCategoria" = sc."IdpptoFaseCategoria" LIMIT 1)::text AS subpartida,
             c.total_global::text AS total_global, c.prorrateada, c.id_proveedor,
             COALESCE(a."NombreComercial", a."Anexo")::text AS proveedor, c.fecha::text AS fecha, c.referencia::text AS referencia,
             c.moneda_id::text AS moneda_id, c.moneda_simbolo::text AS moneda_simbolo, c.incluye_igv, c.afecto_igv,
             c.forma_pago::text AS forma_pago, c.dias_credito, c.adelanto_porcentaje::text AS adelanto_porcentaje,
             c.medio_pago::text AS medio_pago, c.plazo_entrega_dias, c.validez_dias, c.garantia::text AS garantia,
             c.condiciones, c.archivo_url::text AS archivo_url, c.registrado_por::text AS registrado_por,
             c.garantia_porcentaje::text AS garantia_porcentaje, c.numero_valorizaciones, c.meses_garantia,
             c.tarifa_hora::text AS tarifa_hora
        FROM ppto_cotizacion c
        JOIN anexos a ON a.id = c.id_proveedor
        LEFT JOIN ppto_paquete pq ON pq.id = c.id_paquete
        LEFT JOIN "ppto_DetalleFases" f ON f.id = c.id_detalle_fase
        LEFT JOIN "ppto_DetalleFasesCate" sc ON sc.id = c.id_detalle_categoria
        LEFT JOIN "ppto_Fases" m ON m."IdpptoFase" = f."IdpptoFase"
       WHERE c.id_presupuesto = ${ppto.id}::int AND (${idPq}::int = 0 OR c.id_paquete = ${idPq}::int)
         AND (${idFase}::int = 0 OR c.id_detalle_fase = ${idFase}::int)
         AND (${idSub}::int = 0 OR c.id_detalle_categoria = ${idSub}::int)
         AND (${idCot}::int = 0 OR c.id = ${idCot}::int)
       ORDER BY pq.orden NULLS LAST, c.id_paquete, c.id`;
    if (cabeceras.length === 0) return [];

    const lineas = await q.rows<LineaRow>(LINEA_SPEC)`
      SELECT x.id, x.id_cotizacion, x.id_ppto_item, i."Item"::text AS numero_item, fc.id AS id_subfase,
             COALESCE((SELECT m."Descripcion" FROM "ppto_FasesCategorias" m WHERE m."IdpptoFaseCategoria" = fc."IdpptoFaseCategoria" LIMIT 1),
                      'Subfase #' || fc.id::text)::text AS subfase,
             p.codigo::text AS codigo, p.descripcion::text AS descripcion, COALESCE(u.simbolo, u.codigo)::text AS unidad,
             x.cotiza, x.cantidad::text AS cantidad, i."Cantidad"::text AS cantidad_item, x.precio_unitario::text AS precio_unitario,
             x.plazo_entrega_dias, x.marca_modelo::text AS marca_modelo, x.observaciones,
             COALESCE(i.id_ppto_cot_detalle_ganadora = x.id, false) AS adjudicada
        FROM ppto_cotizacion_detalle x
        JOIN ppto_cotizacion c ON c.id = x.id_cotizacion
        JOIN "ppto_DetalleItems" i ON i.id = x.id_ppto_item
        JOIN "ppto_DetalleFasesCate" fc ON fc.id = i.id_detalle_categoria
        JOIN producto p ON p.id = i.id_producto
        JOIN unidad_medida u ON u.id = i.id_unidad_medida
       WHERE c.id_presupuesto = ${ppto.id}::int AND (${idPq}::int = 0 OR c.id_paquete = ${idPq}::int)
         AND (${idFase}::int = 0 OR c.id_detalle_fase = ${idFase}::int)
         AND (${idSub}::int = 0 OR c.id_detalle_categoria = ${idSub}::int)
         AND (${idCot}::int = 0 OR c.id = ${idCot}::int)
       ORDER BY x.id_cotizacion, fc.id, i."Orden", x.id_ppto_item`;

    const cubiertos = await itemsCubiertos(
      this.sql,
      ppto.codigo,
      [...new Map(lineas.map((l) => [l.id_ppto_item, { id: l.id_ppto_item, cantidad: l.cantidad_item }])).values()],
    );

    return cabeceras.map((c) => {
      const propias = lineas.filter((l) => l.id_cotizacion === c.id);
      const tot = totalesCotizacion(
        propias.map((l) => ({ cotiza: l.cotiza, cantidad: Number(l.cantidad), precio: Number(l.precio_unitario) })),
        c.incluye_igv,
        c.afecto_igv,
      );
      const lineasResp: PptoCotizacionLineaResponseDto[] = propias.map((l) => {
        const p = preciosOferta(Number(l.precio_unitario), c.incluye_igv, c.afecto_igv);
        return {
          id: l.id,
          id_ppto_item: l.id_ppto_item,
          numero_item: l.numero_item,
          id_subfase: l.id_subfase,
          subfase: l.subfase,
          codigo: l.codigo,
          descripcion: l.descripcion,
          unidad: l.unidad,
          cotiza: l.cotiza,
          cantidad: l.cantidad,
          cantidad_item: l.cantidad_item,
          cantidad_distinta: l.cotiza && !cantidadCompleta(Number(l.cantidad), Number(l.cantidad_item)),
          precio_unitario: l.precio_unitario,
          precio_sin_igv: f4(p.sin),
          precio_con_igv: f4(p.con),
          subtotal_sin_igv: f2(l.cotiza ? Number(l.cantidad) * p.sin : 0),
          plazo_entrega_dias: l.plazo_entrega_dias,
          marca_modelo: l.marca_modelo,
          observaciones: l.observaciones,
          adjudicada: l.adjudicada,
        };
      });
      return {
        ...c,
        total_sin_igv: f2(tot.subtotal),
        igv: f2(tot.igv),
        total: f2(tot.total),
        items_adjudicados: lineasResp.filter((l) => l.adjudicada).length,
        protegida: lineasResp.some((l) => l.adjudicada && cubiertos.has(l.id_ppto_item)),
        lineas: lineasResp,
      };
    });
  }
}

function aCompromisoDto(c: CompromisoItem) {
  return {
    id_requerimiento: c.id_requerimiento,
    numero_requerimiento: c.numero_requerimiento,
    estado_requerimiento: c.estado_requerimiento,
    id_documento: c.id_documento,
    numero_documento: c.numero_documento,
    estado_documento: c.estado_documento,
  };
}
