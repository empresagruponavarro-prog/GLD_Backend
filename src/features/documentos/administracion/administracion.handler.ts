import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { AuthUser } from '../../../platform/auth/jwt/auth-user.js';
import { pageParams, toPaginated, type Paginated } from '../../../platform/db/pagination.js';
import { DB, type Database } from '../../../prisma/prisma.module.js';
import { AlmacenSql, B, I, IN, T, TN, sqlTag, type Tx } from '../../almacen/shared/almacen-sql.js';
import { insertarFondoCajaChica } from '../../caja-chica/shared/crear-fondo.js';
import { leerOrdenGasto, sincronizarDeductivoDeOrden } from '../../valorizaciones/shared/deductivo-de-origen.js';
import { exigirMontosEditables, exigirSinDescuentos, exigirSinValorizaciones } from '../../valorizaciones/shared/guardas.js';
import { impedimentosDePagoYAlmacen, marcarDocumentoAnulado } from '../shared/anular-documento.js';
import { InventarioLedger } from '../../almacen/shared/inventario-ledger.js';
import { CotizacionHandler } from '../../requerimientos/cotizaciones/cotizacion.handler.js';
import { exigirNoProvisional } from '../shared/estado-documento.js';
import { RequerimientoHandler } from '../../requerimientos/requerimiento/requerimiento.handler.js';
import { saldosPago } from '../../tesoreria/shared/do-saldos-pago.js';
import { consultarDocumentos, type DocumentoConsultado } from '../../tesoreria/shared/documentos-consulta.js';
import { cargarTopesAvance, type InfoTope } from '../../tesoreria/shared/tope-avance-carga.js';
import {
  IGV_PCT,
  RETENCION_PCT,
  UMBRAL_SOLES,
  calcularTributos,
  netoProveedor,
  redondear,
} from '../../tesoreria/shared/tributos.js';
import { exigirPaqueteDelCc } from '../../presupuestos/procura/shared/paquete-de-cc.js';
import { insertarDocumentoOrigen, totalEnSoles } from '../shared/documento-origen-insert.js';
import { agruparDocumentos, type GrupoDocumentos } from './agrupar-documentos.js';
import { toLimaDate } from '../../../platform/db/temporal.js';
import {
  AnularDocumentoDto,
  CreateDocumentoDirectoDto,
  ListDocumentosAdminQueryDto,
  UpdateDeduccionesDto,
} from './administracion.dto.js';

/** Condiciones de la cotización ganadora vinculada al documento (para imprimir la orden: plazo, garantía, adelanto…). */
export interface CotizacionDelDocumento {
  numero: string;
  referencia: string | null;
  plazo_entrega_dias: number | null;
  validez_dias: number | null;
  garantia: string | null;
  adelanto_porcentaje: string | null;
  medio_pago: string | null;
  condiciones: string | null;
  archivo_url: string | null;
}

/** Condiciones del contratista que encabezan una orden de servicio (plan 15, RN-09): las del contrato o, sin él, las de la cotización. */
export interface CondicionesDelDocumento {
  origen: 'CONTRATO' | 'COTIZACION';
  adelanto_porcentaje: string | null;
  garantia_porcentaje: string | null;
  numero_valorizaciones: number | null;
  meses_garantia: number | null;
}

export interface DocumentoDetalle extends Omit<DocumentoConsultado, 'total_filas'> {
  lineas: Array<Record<string, unknown>>;
  programaciones: Array<Record<string, unknown>>;
  pagos: Array<Record<string, unknown>>;
  retencion_motivo: string;
  /** Cotización ganadora vinculada (`id_cotizacion`); `null` en los documentos sin cotización. */
  cotizacion: CotizacionDelDocumento | null;
  /** Paquete de procura del documento (plan 15). */
  paquete: { id: number; codigo: string; nombre: string } | null;
  /** Solo en una orden de servicio que tenga contrato o una cotización con condiciones. */
  condiciones: CondicionesDelDocumento | null;
  /** Solo en una orden de servicio de un presupuesto: adelanto, avance de obra y lo que ya se puede pagar. */
  tope_avance: Omit<InfoTope, 'lineas'> | null;
}

const EPS = 0.005;
/** La agrupación suma todos los documentos de los filtros, sin paginar. */
const SIN_PAGINAR = 1_000_000;
const CLASES_RETENIDAS = ['ORDEN_COMPRA', 'ORDEN_SERVICIO', 'PAGO_SERVICIO', 'OTRO'];

@Injectable()
export class AdministracionHandler {
  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly sql: AlmacenSql,
    private readonly ledger: InventarioLedger,
    private readonly requerimientos: RequerimientoHandler,
    private readonly cotizaciones: CotizacionHandler,
  ) {}

  // ---------------------------------------------------------------- lectura

  async list(query: ListDocumentosAdminQueryDto): Promise<Paginated<Omit<DocumentoConsultado, 'total_filas'>>> {
    const { page, pageSize, offset } = pageParams(query);
    const rows = await consultarDocumentos(this.sql, query, pageSize, offset);
    const total = rows[0]?.total_filas ?? 0;
    return toPaginated(
      rows.map(({ total_filas: _t, ...r }) => r),
      total,
      page,
      pageSize,
    );
  }

  /** Subtotales por centro de costos y paquete con los mismos filtros de la lista (plan 15, RN-22). */
  async grupos(query: ListDocumentosAdminQueryDto): Promise<GrupoDocumentos[]> {
    return agruparDocumentos(await consultarDocumentos(this.sql, query, SIN_PAGINAR, 0));
  }

  async getById(id: number): Promise<DocumentoDetalle> {
    const [row] = await consultarDocumentos(this.sql, { id }, 1, 0);
    if (!row) throw new NotFoundException(`Documento de origen ${id} no encontrado`);
    const { total_filas: _t, ...doc } = row;
    const q = sqlTag(this.sql);

    let idEmpresa = doc.id_empresa;
    let empresa = doc.empresa;
    if (idEmpresa === null && doc.id_centro_costo !== null) {
      const [empCc] = await q.rows<{ id_empresa: number | null; empresa: string | null }>({ id_empresa: IN, empresa: TN })`
        SELECT cc.id_empresa, e.razon_social::text AS empresa
          FROM "CentroCostos" cc
          LEFT JOIN empresas e ON e.id_empresa = cc.id_empresa
         WHERE cc.id = ${doc.id_centro_costo}::int`;
      if (empCc?.id_empresa !== null && empCc?.id_empresa !== undefined) {
        idEmpresa = empCc.id_empresa;
        empresa = empCc.empresa;
      }
    }

    const lineas = await q.rows<Record<string, unknown>>({
      id: I,
      codigo: TN,
      descripcion: TN,
      tipo_producto: TN,
      cantidad: T,
      precio: T,
      monto: T,
      id_requerimiento_detalle: IN,
      especificaciones: TN,
    })`
      SELECT l.id, l."ProductoCodigo"::text AS codigo, p.descripcion::text AS descripcion, l."TipoProducto"::text AS tipo_producto,
             COALESCE(l."Cantidad", 0)::text AS cantidad, COALESCE(l."Precio", 0)::text AS precio, COALESCE(l.monto, 0)::text AS monto,
             l.id_requerimiento_detalle,
             -- Plan 19 (RN-11): las especificaciones de la cotización con la que se generó la orden.
             (SELECT x.especificaciones FROM "documentosOrigen" o
                JOIN cotizacion_detalle x ON x.id_cotizacion = o.id_cotizacion AND x.id_requerimiento_detalle = l.id_requerimiento_detalle
               WHERE o.id = l.id_orden_compra) AS especificaciones
        FROM "ordenCompraDetalle" l LEFT JOIN producto p ON p.id = l.id_producto
       WHERE l.id_orden_compra = ${id}::int ORDER BY l.id`;

    const programaciones = await q.rows<Record<string, unknown>>({
      id: I,
      concepto: T,
      fecha_programada: T,
      urgente: B,
      monto: T,
      medio_pago: T,
      id_cuenta: IN,
      cuenta: TN,
      cuenta_destino: TN,
      estado: T,
      observaciones: TN,
    })`
      SELECT g.id, g.concepto::text AS concepto, g.fecha_programada::text AS fecha_programada, g.urgente, g.monto::text AS monto,
             g.medio_pago::text AS medio_pago, g.id_cuenta, c.nombre::text AS cuenta, g.cuenta_destino::text AS cuenta_destino,
             g.estado::text AS estado, g.observaciones
        FROM pago_programado g LEFT JOIN cuenta_tesoreria c ON c.id = g.id_cuenta
       WHERE g.id_documento_origen = ${id}::int ORDER BY g.fecha_programada, g.id`;

    const pagos = await q.rows<Record<string, unknown>>({
      id: I,
      numero: T,
      concepto: T,
      fecha_pago: T,
      monto: T,
      medio_pago: T,
      cuenta: TN,
      numero_operacion: TN,
      estado: T,
    })`
      SELECT p.id, p.numero::text AS numero, p.concepto::text AS concepto, p.fecha_pago::text AS fecha_pago, p.monto::text AS monto,
             p.medio_pago::text AS medio_pago, c.nombre::text AS cuenta, p.numero_operacion::text AS numero_operacion, p.estado::text AS estado
        FROM pago p LEFT JOIN cuenta_tesoreria c ON c.id = p.id_cuenta
       WHERE p.id_documento_origen = ${id}::int ORDER BY p.id`;

    const [cot] = await q.rows<CotizacionDelDocumento>({
      numero: T,
      referencia: TN,
      plazo_entrega_dias: IN,
      validez_dias: IN,
      garantia: TN,
      adelanto_porcentaje: TN,
      medio_pago: TN,
      condiciones: TN,
      archivo_url: TN,
    })`
      SELECT c.numero::text AS numero, c.referencia::text AS referencia, c.plazo_entrega_dias, c.validez_dias, c.garantia::text AS garantia,
             c.adelanto_porcentaje::text AS adelanto_porcentaje, c.medio_pago::text AS medio_pago, c.condiciones, c.archivo_url::text AS archivo_url
        FROM "documentosOrigen" o JOIN cotizacion c ON c.id = o.id_cotizacion WHERE o.id = ${id}::int`;
    const tope = (await cargarTopesAvance(this.sql, this.db.orm.public, [row])).get(id);
    const resumenTope = tope ? (({ lineas: _l, ...r }) => r)(tope) : null;

    return {
      ...doc,
      id_empresa: idEmpresa,
      empresa,
      lineas,
      programaciones,
      pagos,
      retencion_motivo: await this.motivoRetencion(doc),
      cotizacion: cot ?? null,
      paquete: doc.id_ppto_paquete === null ? null : { id: doc.id_ppto_paquete, codigo: doc.paquete_codigo ?? '', nombre: doc.paquete_nombre ?? '' },
      condiciones: doc.clase_documento === 'ORDEN_SERVICIO' ? await this.condicionesDe(id) : null,
      tope_avance: resumenTope,
    };
  }

  /** Manda el contrato (borrador, vigente o liquidado); sin él, lo que diga la cotización. Una cotización sin ningún dato no cuenta. */
  private async condicionesDe(id: number): Promise<CondicionesDelDocumento | null> {
    const q = sqlTag(this.sql);
    const [c] = await q.rows<CondicionesDelDocumento>({
      origen: T,
      adelanto_porcentaje: TN,
      garantia_porcentaje: TN,
      numero_valorizaciones: IN,
      meses_garantia: IN,
    })`
      SELECT CASE WHEN cv.id IS NULL THEN 'COTIZACION' ELSE 'CONTRATO' END AS origen,
             COALESCE(cv.adelanto_porcentaje, c.adelanto_porcentaje)::text AS adelanto_porcentaje,
             COALESCE(cv.garantia_porcentaje, c.garantia_porcentaje)::text AS garantia_porcentaje,
             COALESCE(cv.numero_valorizaciones, c.numero_valorizaciones) AS numero_valorizaciones,
             COALESCE(cv.meses_garantia, c.meses_garantia) AS meses_garantia
        FROM "documentosOrigen" o
        LEFT JOIN contrato_valorizacion cv ON cv.id_documento_origen = o.id AND cv.estado::text <> 'ANULADO'
        LEFT JOIN cotizacion c ON c.id = o.id_cotizacion
       WHERE o.id = ${id}::int
         AND (cv.id IS NOT NULL OR c.adelanto_porcentaje IS NOT NULL OR c.garantia_porcentaje IS NOT NULL
              OR c.numero_valorizaciones IS NOT NULL OR c.meses_garantia IS NOT NULL)`;
    return c ?? null;
  }

  /**
   * Valorización de una orden de servicio de un presupuesto (plan 09, respuesta 6): lo ejecutado según el avance de obra por línea, el adelanto,
   * lo que ya se liberó y lo que falta. Alimenta el formato impreso que acompaña a cada pago parcial.
   */
  async valorizacion(id: number) {
    const [row] = await consultarDocumentos(this.sql, { id }, 1, 0);
    if (!row) throw new NotFoundException(`Documento de origen ${id} no encontrado`);
    const info = (await cargarTopesAvance(this.sql, this.db.orm.public, [row])).get(id);
    if (!info) {
      throw new BadRequestException('Solo una orden de servicio registrada que nació de un presupuesto lleva valorización por avance');
    }
    const f2 = (n: number) => n.toFixed(2);
    return {
      id: row.id,
      numero_documento: row.numero_documento,
      estado: row.estado,
      proveedor: row.proveedor,
      centro_costo: row.centro_costo,
      moneda_id: row.moneda_id,
      moneda_simbolo: row.moneda_simbolo,
      total: row.total,
      neto_proveedor: row.neto_proveedor,
      adelanto_porcentaje: info.adelanto_porcentaje,
      avance_pct: info.avance_pct,
      pct_aplicado: info.pct_aplicado,
      /** Lo máximo liberado hasta hoy por el adelanto y el avance. */
      liberado: f2(info.tope),
      pagado: f2(info.pagado),
      programado: f2(info.programado),
      disponible: f2(info.disponible),
      sugerido: f2(info.sugerido),
      lineas: info.lineas.map((l) => ({ ...l, monto: f2(l.monto), monto_valorizado: f2(l.monto_valorizado) })),
    };
  }

  /** FUR, cuadro comparativo, documento, recepciones, programaciones y pagos del expediente. */
  async expediente(id: number) {
    const documento = await this.getById(id);
    const q = sqlTag(this.sql);
    const recepciones = await q.rows<Record<string, unknown>>({
      id: I,
      numero: T,
      fecha: T,
      estado: T,
      lineas: I,
    })`
      SELECT a.id, a.numero::text AS numero, a.fecha::text AS fecha, a.estado::text AS estado,
             (SELECT count(*)::int FROM almacen_documento_detalle d WHERE d.id_documento = a.id) AS lineas
        FROM almacen_documento a WHERE a.id_orden_compra = ${id}::int ORDER BY a.id`;
    const idFur = documento.id_requerimiento;
    return {
      documento,
      requerimiento: idFur ? await this.requerimientos.getById(idFur) : null,
      cuadro_comparativo: idFur ? await this.cuadroSiHay(idFur) : null,
      recepciones,
    };
  }

  // -------------------------------------------------------------- escritura

  /** Gasto financiero, pago de servicios, otros, planillas o caja chica sin pasar por FUR (sin lineas). */
  async crearDirecto(dto: CreateDocumentoDirectoDto, user?: AuthUser): Promise<DocumentoDetalle> {
    const id = await this.db.transaction(async (tx) => {
      await this.validarReferencias(tx, dto.id_anexo, dto.id_centro_costo, dto.id_fase, dto.id_area);
      if (dto.id_ppto_paquete) {
        if (!dto.id_centro_costo) throw new BadRequestException({ codigo: 'PAQUETE_INVALIDO', message: 'Para imputar a un paquete indique el centro de costos' });
        await exigirPaqueteDelCc(this.sql, dto.id_ppto_paquete, dto.id_centro_costo, tx);
      }
      const esCajaChica = dto.clase_documento === 'CAJA_CHICA';
      let idEmpresa: number | null = null;
      if (esCajaChica && dto.id_centro_costo) {
        const [cc] = await sqlTag(this.sql).rows<{ id_empresa: number | null }>({ id_empresa: IN }, tx)`
          SELECT id_empresa FROM "CentroCostos" WHERE id = ${dto.id_centro_costo}::int`;
        idEmpresa = cc?.id_empresa ?? null;
      }
      const monedaId = dto.moneda_id ?? 'PEN';
      const monedaSimbolo = dto.moneda_simbolo ?? (dto.moneda_id && dto.moneda_id !== 'PEN' ? null : 'S/');
      const doc = await insertarDocumentoOrigen(this.sql, this.ledger, tx, {
        clase: dto.clase_documento as never,
        tipoOc: null,
        idCentroCosto: dto.id_centro_costo ?? null,
        idFase: dto.id_fase ?? null,
        idArea: dto.id_area ?? null,
        idAnexo: dto.id_anexo,
        idCategoria: null,
        fechaEmision: dto.fecha_emision,
        formaPago: dto.forma_pago ?? null,
        monedaId,
        monedaSimbolo,
        monto: Number(dto.monto),
        afectoIgv: dto.afecto_igv ?? true,
        diasCredito: dto.dias_credito ?? null,
        fechaVencimiento: dto.fecha_vencimiento ?? null,
        comentarios: dto.concepto,
        idRequerimiento: null,
        idCotizacion: null,
        idPaquete: dto.id_ppto_paquete ?? null,
        idEmpresa,
        detraccionPorcentaje: dto.detraccion_porcentaje,
        retencionManual: dto.retencion_monto,
        renta4ta: dto.renta_4ta,
        dsctoCompras: dto.dscto_compras,
        dsctoIntervencion: dto.dscto_intervencion,
        dsctoOtros: dto.dscto_otros,
        lineas: [],
      });
      if (esCajaChica) {
        const montoFondo = await totalEnSoles(this.sql, tx, doc.total, monedaId, monedaSimbolo, dto.fecha_emision);
        await insertarFondoCajaChica(this.sql, tx, {
          idTrabajador: dto.id_anexo,
          monto: montoFondo,
          fecha: dto.fecha_emision,
          idEmpresa,
          registradoPor: user?.usuario ?? 'SISTEMA',
        });
      }
      return doc.id;
    });
    return this.getById(id);
  }

  async actualizarDeducciones(id: number, dto: UpdateDeduccionesDto, user?: AuthUser): Promise<DocumentoDetalle> {
    await this.db.transaction(async (tx) => {
      const q = sqlTag(this.sql);
      const [doc] = await q.rows<{
        estado: string;
        clase: string;
        monto: string;
        total: string;
        afecto: boolean;
        moneda_id: string | null;
        simbolo: string | null;
        id_anexo: number | null;
        emision: string | null;
        det_pct: string | null;
        ret_manual: boolean;
        ret_monto: string | null;
        renta: string;
        dc: string;
        di: string;
        dotros: string;
      }>(
        {
          estado: T, clase: T, monto: T, total: T, afecto: B, moneda_id: TN, simbolo: TN, id_anexo: IN, emision: TN,
          det_pct: TN, ret_manual: B, ret_monto: TN, renta: T, dc: T, di: T, dotros: T,
        },
        tx,
      )`
        SELECT estado::text AS estado, COALESCE(clase_documento::text, 'OTRO') AS clase, COALESCE(monto, 0)::text AS monto,
               COALESCE(total, 0)::text AS total, afecto_igv AS afecto, moneda_id::text AS moneda_id, moneda_simbolo::text AS simbolo,
               id_anexo, fecha_emision::date::text AS emision, detraccion_porcentaje::text AS det_pct, retencion_manual AS ret_manual,
               retencion_monto::text AS ret_monto, COALESCE(renta_4ta, 0)::text AS renta, COALESCE(dscto_compras, 0)::text AS dc,
               COALESCE(dscto_intervencion, 0)::text AS di, COALESCE(dscto_otros, 0)::text AS dotros
          FROM "documentosOrigen" WHERE id = ${id}::int FOR UPDATE`;
      if (!doc) throw new NotFoundException(`Documento de origen ${id} no encontrado`);
      exigirNoProvisional(doc.estado, 'cambiar las deducciones');
      if (doc.estado !== 'REGISTRADO') throw new ConflictException(`Un documento ${doc.estado} no se puede modificar`);

      const cambiaMontos =
        dto.renta_4ta !== undefined ||
        dto.dscto_compras !== undefined ||
        dto.dscto_intervencion !== undefined ||
        dto.dscto_otros !== undefined ||
        dto.detraccion_porcentaje !== undefined ||
        dto.retencion_monto !== undefined ||
        dto.afecto_igv !== undefined;
      if (cambiaMontos) {
        const descuentosSueltos = (dto.dscto_compras ?? 0) + (dto.dscto_intervencion ?? 0) + (dto.dscto_otros ?? 0) > 0;
        await exigirMontosEditables(this.sql, tx, id, descuentosSueltos);
      }
      const saldos = (await saldosPago(this.sql, [id], tx)).get(id);
      if (cambiaMontos && saldos && (saldos.PROVEEDOR.pagado > 0 || saldos.DETRACCION.pagado > 0)) {
        throw new ConflictException('El documento ya tiene pagos registrados; anule los pagos antes de cambiar montos o deducciones');
      }
      if (dto.id_area !== undefined) {
        const [a] = await q.rows<{ id: number }>({ id: I }, tx)`SELECT id FROM area WHERE id = ${dto.id_area}::int AND estado`;
        if (!a) throw new BadRequestException(`Área ${dto.id_area} no existe o está inactiva`);
      }

      const antes = await leerOrdenGasto(this.sql, tx, id);
      const afecto = dto.afecto_igv ?? doc.afecto;
      const monto = Number(doc.monto);
      const igv = afecto ? redondear((monto * IGV_PCT) / 100) : 0;
      const total = redondear(monto + igv);
      const renta = dto.renta_4ta ?? Number(doc.renta);
      const dc = dto.dscto_compras ?? Number(doc.dc);
      const di = dto.dscto_intervencion ?? Number(doc.di);
      const dotros = dto.dscto_otros ?? Number(doc.dotros);

      const [prov] = doc.id_anexo
        ? await q.rows<{ ex: boolean }>({ ex: B }, tx)`SELECT COALESCE(exceptuado_retencion, false) AS ex FROM anexos WHERE id = ${doc.id_anexo}::int`
        : [];
      const totalSoles = await totalEnSoles(this.sql, tx, total, doc.moneda_id, doc.simbolo, doc.emision ?? toLimaDate(new Date())!);
      let retencionManual: number | undefined;
      if (dto.retencion_monto === null) retencionManual = undefined;
      else if (dto.retencion_monto !== undefined) retencionManual = dto.retencion_monto;
      else if (doc.ret_manual) retencionManual = Number(doc.ret_monto ?? 0);
      const trib = calcularTributos({
        clase: doc.clase,
        afectoIgv: afecto,
        total,
        totalSoles,
        proveedorExceptuado: prov?.ex ?? false,
        detraccionPorcentaje: dto.detraccion_porcentaje ?? (doc.det_pct === null ? 0 : Number(doc.det_pct)),
        retencionManual,
      });

      const neto = netoProveedor({
        total,
        renta4ta: renta,
        dsctoCompras: dc,
        dsctoIntervencion: di,
        dsctoOtros: dotros,
        detraccionPorcentaje: trib.detraccion_porcentaje,
        retencionMonto: trib.retencion_monto,
      });
      if (neto < -EPS) throw new BadRequestException('Las deducciones superan el total del documento');
      if (saldos && saldos.PROVEEDOR.programado + saldos.PROVEEDOR.pagado > neto + EPS) {
        throw new ConflictException('El nuevo monto a pagar es menor a lo ya programado; cancele programaciones primero');
      }
      if (saldos && saldos.DETRACCION.programado + saldos.DETRACCION.pagado > (trib.detraccion_monto ?? 0) + EPS) {
        throw new ConflictException('La nueva detracción es menor a lo ya programado; cancele programaciones primero');
      }

      await q.run(tx)`
        UPDATE "documentosOrigen" SET
          afecto_igv = ${afecto}::boolean, igv = ${String(igv)}::numeric, total = ${String(total)}::numeric,
          renta_4ta = ${String(renta)}::numeric, dscto_compras = ${String(dc)}::numeric,
          dscto_intervencion = ${String(di)}::numeric, dscto_otros = ${String(dotros)}::numeric,
          detraccion_porcentaje = CASE WHEN ${trib.detraccion_porcentaje !== null}::boolean THEN ${String(trib.detraccion_porcentaje ?? 0)}::numeric END,
          detraccion_monto = CASE WHEN ${trib.detraccion_monto !== null}::boolean THEN ${String(trib.detraccion_monto ?? 0)}::numeric END,
          retencion_porcentaje = CASE WHEN ${trib.retencion_porcentaje !== null}::boolean THEN ${String(trib.retencion_porcentaje ?? 0)}::numeric END,
          retencion_monto = CASE WHEN ${trib.retencion_monto !== null}::boolean THEN ${String(trib.retencion_monto ?? 0)}::numeric END,
          retencion_manual = ${trib.retencion_manual}::boolean,
          dias_credito = CASE WHEN ${dto.dias_credito !== undefined}::boolean THEN ${dto.dias_credito ?? 0}::int ELSE dias_credito END,
          fecha_vencimiento = CASE WHEN ${dto.fecha_vencimiento !== undefined}::boolean
                                   THEN NULLIF(${dto.fecha_vencimiento ?? ''}::text, '')::date ELSE fecha_vencimiento END,
          id_area = CASE WHEN ${dto.id_area !== undefined}::boolean THEN ${dto.id_area ?? 0}::int ELSE id_area END
         WHERE id = ${id}::int`;
      await sincronizarDeductivoDeOrden(this.sql, tx, id, user?.usuario ?? 'SISTEMA', antes);
    });
    return this.getById(id);
  }

  async anular(id: number, dto: AnularDocumentoDto): Promise<DocumentoDetalle> {
    await this.db.transaction(async (tx) => {
      const q = sqlTag(this.sql);
      const [doc] = await q.rows<{ estado: string }>({ estado: T }, tx)`
        SELECT estado::text AS estado FROM "documentosOrigen" WHERE id = ${id}::int FOR UPDATE`;
      if (!doc) throw new NotFoundException(`Documento de origen ${id} no encontrado`);
      if (doc.estado === 'ANULADO') throw new ConflictException('El documento ya está anulado');
      exigirNoProvisional(doc.estado, 'anular el documento');

      const [impedimento] = await impedimentosDePagoYAlmacen(this.sql, tx, id);
      if (impedimento) throw new ConflictException(`El documento ${impedimento}`);
      await exigirSinValorizaciones(this.sql, tx, id, 'anular el documento');
      await exigirSinDescuentos(this.sql, tx, id, 'anular el documento');

      await marcarDocumentoAnulado(this.sql, tx, id, dto.motivo ?? '');
    });
    return this.getById(id);
  }

  // ---------------------------------------------------------------- privado

  private async cuadroSiHay(idFur: number) {
    try {
      return await this.cotizaciones.cuadroComparativo(idFur);
    } catch {
      return null;
    }
  }

  private async validarReferencias(
    tx: Tx,
    idAnexo: number,
    idCentroCosto?: number,
    idFase?: number,
    idArea?: number,
  ): Promise<void> {
    const q = sqlTag(this.sql);
    const [a] = await q.rows<{ id: number }>({ id: I }, tx)`SELECT id FROM anexos WHERE id = ${idAnexo}::int`;
    if (!a) throw new BadRequestException(`Anexo ${idAnexo} no existe`);
    if (idCentroCosto !== undefined) {
      const [c] = await q.rows<{ id: number }>({ id: I }, tx)`SELECT id FROM "CentroCostos" WHERE id = ${idCentroCosto}::int`;
      if (!c) throw new BadRequestException(`Centro de costos ${idCentroCosto} no existe`);
    }
    if (idFase !== undefined) {
      const [f] = await q.rows<{ id: number }>({ id: I }, tx)`SELECT id FROM "ppto_Fases" WHERE id = ${idFase}::int`;
      if (!f) throw new BadRequestException(`Fase ${idFase} no existe`);
    }
    if (idArea !== undefined) {
      const [ar] = await q.rows<{ id: number }>({ id: I }, tx)`SELECT id FROM area WHERE id = ${idArea}::int AND estado`;
      if (!ar) throw new BadRequestException(`Área ${idArea} no existe o está inactiva`);
    }
  }

  /** Motivo legible de por que aplica o no la retencion, para mostrarlo junto a las deducciones. */
  private async motivoRetencion(doc: Omit<DocumentoConsultado, 'total_filas'>): Promise<string> {
    if (doc.retencion_manual) return 'Monto ingresado manualmente';
    if (doc.retencion_monto !== null && Number(doc.retencion_monto) > 0) {
      return `${doc.retencion_porcentaje ?? RETENCION_PCT} % — proveedor no exceptuado, total mayor a S/ ${UMBRAL_SOLES}`;
    }
    if (!CLASES_RETENIDAS.includes(doc.clase_documento ?? '')) return 'No aplica: la clase de documento no se retiene';
    if (!doc.afecto_igv) return 'No aplica: operacion no afecta al IGV';
    const q = sqlTag(this.sql);
    const prov = doc.id_anexo
      ? (
          await q.rows<{ ex: boolean }>({ ex: B })`
            SELECT COALESCE(exceptuado_retencion, false) AS ex FROM anexos WHERE id = ${doc.id_anexo}::int`
        )[0]
      : undefined;
    if (prov?.ex) return 'No aplica: proveedor exceptuado de retencion';
    if (doc.detraccion_monto !== null && Number(doc.detraccion_monto) > 0) return 'No aplica: el documento tiene detraccion';
    return `No aplica: total no supera S/ ${UMBRAL_SOLES}`;
  }
}
