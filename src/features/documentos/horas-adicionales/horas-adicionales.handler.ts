import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { AuthUser } from '../../../platform/auth/jwt/auth-user.js';
import { DB, type Database } from '../../../prisma/prisma.module.js';
import { AlmacenSql, B, I, IN, T, TN, sqlTag, type Tx } from '../../almacen/shared/almacen-sql.js';
import { InventarioLedger } from '../../almacen/shared/inventario-ledger.js';
import { esFechaIso, hoyLima } from '../../operaciones-obra/shared/obra-shared.js';
import { ConversorSoles } from '../../tesoreria/shared/conversor-soles.js';
import { altaContrato } from '../../valorizaciones/shared/alta-contrato.js';
import { insertarDocumentoOrigen } from '../shared/documento-origen-insert.js';
import type { AnularHoraAdicionalDto, AprobarHoraAdicionalDto, HoraAdicionalDto, HorasAdicionalesDto, RegistrarHoraAdicionalDto } from './horas-adicionales.dto.js';
import { CONTRATO_ADICIONAL, esLaMismaPersona, montoDeHoras, superaMeta, tarifaElegida, type EstadoHora } from './horas.js';

interface OrdenBase {
  id: number;
  clase: string | null;
  estado: string;
  interna: boolean;
  id_orden_base: number | null;
  id_ppto_paquete: number | null;
  id_centro_costo: number | null;
  id_anexo: number | null;
  id_categoria: number | null;
  id_fase: number | null;
  id_area: number | null;
  id_cotizacion: number | null;
  forma_pago: string | null;
  moneda_id: string | null;
  moneda_simbolo: string | null;
  afecto_igv: boolean;
  dias_credito: number | null;
  numero: string | null;
  proveedor: string | null;
  pago_simple: boolean;
  paquete: string | null;
}

const ORDEN_SPEC = {
  id: I,
  clase: TN,
  estado: T,
  interna: B,
  id_orden_base: IN,
  id_ppto_paquete: IN,
  id_centro_costo: IN,
  id_anexo: IN,
  id_categoria: IN,
  id_fase: IN,
  id_area: IN,
  id_cotizacion: IN,
  forma_pago: TN,
  moneda_id: TN,
  moneda_simbolo: TN,
  afecto_igv: B,
  dias_credito: IN,
  numero: TN,
  proveedor: TN,
  pago_simple: B,
  paquete: TN,
};

interface FilaHora {
  id: number;
  id_documento_origen: number;
  fecha: string;
  horas: string;
  tarifa: string;
  monto: string;
  motivo: string;
  estado: string;
  registrado_por: string;
  aprobado_por: string | null;
  aprobado_en: string | null;
  motivo_sobre_meta: string | null;
  id_orden_adicional: number | null;
  numero_orden_adicional: string | null;
  anulado_por: string | null;
  motivo_anulacion: string | null;
  created_at: string;
}

const num = (v: unknown): number => Number(v ?? 0);

/**
 * Horas adicionales de un proveedor de pago simple (plan 20, F5, RN-05 a RN-08, T-D8): el residente las registra con fecha, horas, tarifa y
 * motivo; el jefe de proyecto (otra persona) las aprueba y entonces nace una **OS adicional** del mismo proveedor y paquete, de pago simple,
 * con su contrato al 100 % para que lleve los dos vistos antes del pago. No pasa por la conciliación de Procura: no es parte de lo cotizado
 * y cambiaría su clave. La orden original no cambia.
 */
@Injectable()
export class HorasAdicionalesHandler {
  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly sql: AlmacenSql,
    private readonly ledger: InventarioLedger,
  ) {}

  // ---------------------------------------------------------------- lectura

  async listar(idDocumento: number, tx?: Tx): Promise<HorasAdicionalesDto> {
    const orden = await this.orden(idDocumento, tx, false);
    const q = sqlTag(this.sql);
    const filas = await q.rows<FilaHora>(
      {
        id: I, id_documento_origen: I, fecha: T, horas: T, tarifa: T, monto: T, motivo: T, estado: T, registrado_por: T, aprobado_por: TN, aprobado_en: TN,
        motivo_sobre_meta: TN, id_orden_adicional: IN, numero_orden_adicional: TN, anulado_por: TN, motivo_anulacion: TN, created_at: T,
      },
      tx,
    )`
      SELECT h.id, h.id_documento_origen, h.fecha::text AS fecha, h.horas::text AS horas, h.tarifa::text AS tarifa, h.monto::text AS monto, h.motivo,
             h.estado::text AS estado, h.registrado_por::text AS registrado_por, h.aprobado_por::text AS aprobado_por, h.aprobado_en::text AS aprobado_en,
             h.motivo_sobre_meta, h.id_orden_adicional, COALESCE(NULLIF(d.numero_documento, ''), NULLIF(d.numero_oc, ''))::text AS numero_orden_adicional,
             h.anulado_por::text AS anulado_por, h.motivo_anulacion, h.created_at::text AS created_at
        FROM orden_hora_adicional h LEFT JOIN "documentosOrigen" d ON d.id = h.id_orden_adicional
       WHERE h.id_documento_origen = ${idDocumento}::int
       ORDER BY h.id`;
    return {
      id_documento_origen: orden.id,
      numero_documento: orden.numero,
      proveedor: orden.proveedor,
      paquete: orden.paquete,
      pago_simple: orden.pago_simple,
      es_adicional: orden.id_orden_base !== null,
      tarifa_cotizada: await this.tarifaCotizada(orden, tx),
      moneda_simbolo: orden.moneda_simbolo,
      horas: filas.map((f): HoraAdicionalDto => ({ ...f, estado: f.estado as EstadoHora })),
    };
  }

  // ------------------------------------------------------------- escritura

  async registrar(idDocumento: number, dto: RegistrarHoraAdicionalDto, user: AuthUser): Promise<HorasAdicionalesDto> {
    if (!esFechaIso(dto.fecha)) throw new BadRequestException('La fecha no es válida');
    if (dto.fecha > hoyLima()) throw new BadRequestException('Las horas adicionales no pueden tener una fecha futura');
    await this.db.transaction(async (tx) => {
      const q = sqlTag(this.sql);
      const orden = await this.orden(idDocumento, tx, true);
      this.exigirAdmite(orden);
      const tarifa = tarifaElegida(dto.tarifa, num(await this.tarifaCotizada(orden, tx)));
      if (tarifa === null) {
        throw new BadRequestException('Indique la tarifa por hora: la cotización del paquete no la trae (tarifa_hora)');
      }
      const monto = montoDeHoras(dto.horas, tarifa);
      if (monto <= 0) throw new BadRequestException('El monto de las horas debe ser mayor a 0');
      await q.run(tx)`
        INSERT INTO orden_hora_adicional (id_documento_origen, fecha, horas, tarifa, monto, motivo, estado, registrado_por)
        VALUES (${idDocumento}::int, ${dto.fecha}::date, ${String(dto.horas)}::numeric, ${String(tarifa)}::numeric, ${String(monto)}::numeric,
                ${dto.motivo}::text, 'REGISTRADA', ${user.usuario}::text)`;
    });
    return this.listar(idDocumento);
  }

  /** Aprueba las horas y crea, en la misma transacción, la OS adicional con su contrato de pago simple. */
  async aprobar(idDocumento: number, idHora: number, dto: AprobarHoraAdicionalDto, user: AuthUser): Promise<HorasAdicionalesDto> {
    await this.db.transaction(async (tx) => {
      const q = sqlTag(this.sql);
      const hora = await this.bloquearHora(tx, idDocumento, idHora);
      if (hora.estado !== 'REGISTRADA') {
        throw new ConflictException({ codigo: 'HORA_NO_REGISTRADA', message: `Las horas están ${hora.estado}: solo se aprueban las registradas` });
      }
      if (esLaMismaPersona(hora.registrado_por, user.usuario)) {
        throw new ConflictException({ codigo: 'APROBADOR_ES_REGISTRANTE', message: 'Quien registró las horas no puede aprobarlas (RN-07)' });
      }
      const orden = await this.orden(idDocumento, tx, true);
      this.exigirAdmite(orden);
      const monto = num(hora.monto);
      await this.exigirMeta(tx, orden, monto, hora.fecha, dto.motivo_sobre_meta);

      const [linea] = await q.rows<{ tipo: string; codigo: string; id_producto: number | null }>({ tipo: T, codigo: T, id_producto: IN }, tx)`
        SELECT "TipoProducto"::text AS tipo, "ProductoCodigo"::text AS codigo, id_producto
          FROM "ordenCompraDetalle" WHERE id_orden_compra = ${idDocumento}::int ORDER BY id LIMIT 1`;
      if (!linea || linea.id_producto === null) {
        throw new ConflictException({ codigo: 'ORDEN_SIN_LINEAS', message: 'La orden original no tiene una línea de servicio de la que tomar el producto' });
      }

      const hoy = hoyLima();
      const comentario = `HORAS ADICIONALES DE LA ${orden.numero ?? 'ORDEN'}: ${hora.horas} H × ${hora.tarifa} · ${hora.fecha} · ${hora.motivo}`;
      const nueva = await insertarDocumentoOrigen(this.sql, this.ledger, tx, {
        clase: 'ORDEN_SERVICIO',
        tipoOc: 'SERVICIO',
        idCentroCosto: orden.id_centro_costo,
        idFase: orden.id_fase,
        idArea: orden.id_area,
        idAnexo: orden.id_anexo,
        idCategoria: orden.id_categoria,
        fechaEmision: hoy,
        formaPago: orden.forma_pago,
        monedaId: orden.moneda_id,
        monedaSimbolo: orden.moneda_simbolo,
        monto,
        afectoIgv: orden.afecto_igv,
        diasCredito: orden.dias_credito,
        fechaVencimiento: null,
        comentarios: comentario.slice(0, 1000),
        idRequerimiento: null,
        idCotizacion: orden.id_cotizacion,
        idPaquete: orden.id_ppto_paquete,
        idOrdenBase: orden.id,
        lineas: [
          {
            idProducto: linea.id_producto,
            codigo: linea.codigo,
            tipoProducto: linea.tipo,
            cantidad: hora.horas,
            precio: hora.tarifa,
            idRequerimientoDetalle: null,
            monto,
          },
        ],
      });
      // Contrato propio de pago simple: lleva los dos vistos antes del pago (RN-03) y se paga cualquier día.
      const contrato = await altaContrato(this.sql, tx, nueva.id, user.usuario, CONTRATO_ADICIONAL);
      if (contrato.id === null) {
        throw new ConflictException({ codigo: 'SIN_PLAN_DE_PAGOS', message: `No se pudo crear el plan de pagos de la OS adicional: ${contrato.motivo}` });
      }
      await q.run(tx)`
        UPDATE orden_hora_adicional
           SET estado = 'APROBADA', aprobado_por = ${user.usuario}::text, aprobado_en = now(), id_orden_adicional = ${nueva.id}::int,
               motivo_sobre_meta = NULLIF(${dto.motivo_sobre_meta ?? ''}::text, '')
         WHERE id = ${idHora}::int`;
    });
    return this.listar(idDocumento);
  }

  /** Anula horas que todavía no se aprobaron. Una ya aprobada se deshace anulando su OS adicional. */
  async anular(idDocumento: number, idHora: number, dto: AnularHoraAdicionalDto, user: AuthUser): Promise<HorasAdicionalesDto> {
    await this.db.transaction(async (tx) => {
      const q = sqlTag(this.sql);
      const hora = await this.bloquearHora(tx, idDocumento, idHora);
      if (hora.estado === 'APROBADA') {
        throw new ConflictException({ codigo: 'HORA_YA_APROBADA', message: 'Las horas ya se aprobaron: para deshacerlas anule la OS adicional que generaron' });
      }
      if (hora.estado === 'ANULADA') throw new ConflictException({ codigo: 'HORA_ANULADA', message: 'Las horas ya están anuladas' });
      await q.run(tx)`
        UPDATE orden_hora_adicional
           SET estado = 'ANULADA', anulado_por = ${user.usuario}::text, anulado_en = now(), motivo_anulacion = ${dto.motivo}::text
         WHERE id = ${idHora}::int`;
    });
    return this.listar(idDocumento);
  }

  // ---------------------------------------------------------------- privado

  private async orden(idDocumento: number, tx: Tx | undefined, bloquear: boolean): Promise<OrdenBase> {
    const q = sqlTag(this.sql);
    if (bloquear && tx) await q.rows<{ id: number }>({ id: I }, tx)`SELECT id FROM "documentosOrigen" WHERE id = ${idDocumento}::int FOR UPDATE`;
    const filas = await q.rows<OrdenBase>(ORDEN_SPEC, tx)`
      SELECT o.id, o.clase_documento::text AS clase, o.estado::text AS estado, COALESCE(o.interna, false) AS interna, o.id_orden_base, o.id_ppto_paquete,
             o.id_centro_costo, o.id_anexo, o.id_categoria, o.id_fase, o.id_area, o.id_cotizacion, o.forma_pago::text AS forma_pago,
             o.moneda_id::text AS moneda_id, o.moneda_simbolo::text AS moneda_simbolo, COALESCE(o.afecto_igv, true) AS afecto_igv, o.dias_credito,
             COALESCE(NULLIF(o.numero_documento, ''), NULLIF(o.numero_oc, ''))::text AS numero,
             COALESCE(NULLIF(a."NombreComercial", ''), a."Anexo")::text AS proveedor,
             COALESCE(pq.pago_simple AND r.origen::text = 'PPTO_ADJUDICACION', false) AS pago_simple, pq.nombre::text AS paquete
        FROM "documentosOrigen" o
        LEFT JOIN anexos a ON a.id = o.id_anexo
        LEFT JOIN ppto_paquete pq ON pq.id = o.id_ppto_paquete
        LEFT JOIN requerimiento r ON r.id = o.id_requerimiento
       WHERE o.id = ${idDocumento}::int`;
    if (filas.length === 0) throw new NotFoundException(`Documento de origen ${idDocumento} no encontrado`);
    return filas[0];
  }

  private exigirAdmite(o: OrdenBase): void {
    if (o.clase !== 'ORDEN_SERVICIO') {
      throw new ConflictException({ codigo: 'SOLO_ORDEN_DE_SERVICIO', message: 'Las horas adicionales son de una orden de servicio' });
    }
    if (o.estado !== 'REGISTRADO') throw new ConflictException({ codigo: 'DOCUMENTO_NO_REGISTRADO', message: `La orden está ${o.estado}` });
    if (o.interna) throw new ConflictException({ codigo: 'ORDEN_INTERNA', message: 'Una orden interna no admite horas adicionales' });
    if (o.id_orden_base !== null) {
      throw new ConflictException({ codigo: 'ORDEN_ES_ADICIONAL', message: 'Es una OS adicional: registre las horas en la orden original' });
    }
    if (!o.pago_simple) {
      throw new ConflictException({ codigo: 'ORDEN_NO_ES_PAGO_SIMPLE', message: 'Solo las órdenes adjudicadas de un paquete de pago simple admiten horas adicionales' });
    }
    if (o.id_anexo === null || o.id_centro_costo === null) {
      throw new ConflictException({ codigo: 'ORDEN_INCOMPLETA', message: 'La orden no tiene proveedor o centro de costos' });
    }
  }

  private async bloquearHora(tx: Tx, idDocumento: number, idHora: number): Promise<{ estado: string; registrado_por: string; horas: string; tarifa: string; monto: string; fecha: string; motivo: string }> {
    const q = sqlTag(this.sql);
    const [h] = await q.rows<{ estado: string; registrado_por: string; horas: string; tarifa: string; monto: string; fecha: string; motivo: string }>(
      { estado: T, registrado_por: T, horas: T, tarifa: T, monto: T, fecha: T, motivo: T },
      tx,
    )`
      SELECT estado::text AS estado, registrado_por::text AS registrado_por, horas::text AS horas, tarifa::text AS tarifa, monto::text AS monto,
             fecha::text AS fecha, motivo
        FROM orden_hora_adicional WHERE id = ${idHora}::int AND id_documento_origen = ${idDocumento}::int FOR UPDATE`;
    if (!h) throw new NotFoundException(`Las horas ${idHora} no existen en la orden ${idDocumento}`);
    return h;
  }

  /** RN-06: la tarifa de la cotización con la que nació la orden o, si no, la de la cotización del paquete del mismo proveedor. */
  private async tarifaCotizada(o: OrdenBase, tx?: Tx): Promise<string | null> {
    const q = sqlTag(this.sql);
    const [r] = await q.rows<{ tarifa: string | null }>({ tarifa: TN }, tx)`
      SELECT COALESCE(
               (SELECT c.tarifa_hora FROM cotizacion c WHERE c.id = NULLIF(${o.id_cotizacion ?? 0}::int, 0)),
               (SELECT pc.tarifa_hora FROM ppto_cotizacion pc
                 WHERE pc.id_paquete = NULLIF(${o.id_ppto_paquete ?? 0}::int, 0) AND pc.id_proveedor = NULLIF(${o.id_anexo ?? 0}::int, 0)
                 ORDER BY pc.id DESC LIMIT 1))::text AS tarifa`;
    return r?.tarifa ?? null;
  }

  /** RN-08: con las horas, lo comprometido en el paquete no pasa de su Meta sin un motivo. Todo en soles y sin IGV. */
  private async exigirMeta(tx: Tx, o: OrdenBase, monto: number, fecha: string, motivo?: string): Promise<void> {
    if (o.id_ppto_paquete === null) return;
    const q = sqlTag(this.sql);
    const [meta] = await q.rows<{ meta: string }>({ meta: T }, tx)`
      SELECT COALESCE(SUM("CostoTotalMeta"), 0)::text AS meta FROM "ppto_DetalleItems" WHERE id_paquete = ${o.id_ppto_paquete}::int`;
    const ordenes = await q.rows<{ monto: string; moneda_id: string | null; moneda_simbolo: string | null; fecha: string }>(
      { monto: T, moneda_id: TN, moneda_simbolo: TN, fecha: T },
      tx,
    )`
      SELECT COALESCE(monto, 0)::text AS monto, moneda_id::text AS moneda_id, moneda_simbolo::text AS moneda_simbolo,
             COALESCE(fecha_emision, now())::date::text AS fecha
        FROM "documentosOrigen" WHERE id_ppto_paquete = ${o.id_ppto_paquete}::int AND estado::text = 'REGISTRADO'`;
    const conversor = new ConversorSoles(this.sql);
    let comprometido = 0;
    for (const d of ordenes) comprometido += await conversor.aSoles(num(d.monto), d.moneda_id, d.moneda_simbolo, d.fecha);
    const nuevo = await conversor.aSoles(monto, o.moneda_id, o.moneda_simbolo, fecha);
    if (superaMeta({ meta: num(meta?.meta), comprometido, nuevo }) && !motivo?.trim()) {
      throw new ConflictException({
        codigo: 'HORAS_SOBRE_META',
        message: `Con estas horas el paquete llegaría a S/ ${(comprometido + nuevo).toFixed(2)} y su Meta es S/ ${num(meta?.meta).toFixed(2)}: indique el motivo (motivo_sobre_meta)`,
      });
    }
  }
}
