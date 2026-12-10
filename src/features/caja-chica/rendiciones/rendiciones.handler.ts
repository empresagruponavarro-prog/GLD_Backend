import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { AuthUser } from '../../../platform/auth/jwt/auth-user.js';
import { DB, type Database } from '../../../prisma/prisma.module.js';
import { AlmacenSql, I, IN, T, TN, sqlTag, type Tx } from '../../almacen/shared/almacen-sql.js';
import { InventarioLedger } from '../../almacen/shared/inventario-ledger.js';
import { insertarDocumentoOrigen } from '../../documentos/shared/documento-origen-insert.js';
import { estadoPago, saldosPago, type EstadoPago } from '../../tesoreria/shared/do-saldos-pago.js';
import { hoyLima, r2, siguienteNumeroRendicion, transicion, type AccionRendicion, type EstadoRendicion } from '../caja-chica.reglas.js';
import { GastosHandler, type GastoDto } from '../gastos/gastos.handler.js';
import { SincronizarPagosService } from '../shared/sincronizar-pagos.service.js';
import type { ArmarRendicionDto } from './rendiciones.dto.js';

interface FilaRendicion {
  id: number;
  numero: string;
  id_fondo: number;
  id_trabajador: number;
  responsable: string;
  area: string | null;
  empresa: string;
  monto_fondo: string;
  desde: string;
  hasta: string;
  estado: EstadoRendicion;
  comentario: string | null;
  total: string;
  cantidad: number;
  elaborado_por: string | null;
  aprobado_por: string | null;
  aprobado_en: string | null;
  pagado_por: string | null;
  pagado_en: string | null;
  creado: string;
  id_documento: number | null;
  numero_documento: string | null;
  doc_total: string | null;
}

export interface RendicionDto {
  id: number;
  numero: string;
  id_fondo: number;
  responsable: string;
  area: string | null;
  empresa: string;
  /** Monto del fondo («su caja chica es de…»): sirve para mostrar cuánto se pasó del fondo. */
  monto_fondo: string;
  desde: string;
  hasta: string;
  estado: EstadoRendicion;
  comentario: string | null;
  total: string;
  cantidad_gastos: number;
  elaborado_por: string | null;
  aprobado_por: string | null;
  fecha_aprobacion: string | null;
  pagado_por: string | null;
  fecha_pago: string | null;
  fecha_creacion: string;
  /** Documento CCH que nace al aprobar y que Tesorería programa y paga. */
  numero_documento: string | null;
  /** Estado del pago del documento en Tesorería (`SIN_PROGRAMAR`, `PROGRAMADO`, `PARCIAL`, `PAGADO`); `null` antes de aprobar. */
  estado_pago: EstadoPago | null;
}

export interface RendicionDetalleDto extends RendicionDto {
  gastos: GastoDto[];
}

const SPEC = {
  id: I, numero: T, id_fondo: I, id_trabajador: I, responsable: T, area: TN, empresa: T, monto_fondo: T, desde: T, hasta: T, estado: T, comentario: TN, total: T, cantidad: I,
  elaborado_por: TN, aprobado_por: TN, aprobado_en: TN, pagado_por: TN, pagado_en: TN, creado: T, id_documento: IN, numero_documento: TN, doc_total: TN,
} as const;

const dia = (t: string | null): string | null => (t ? t.slice(0, 10) : null);

/** Rendiciones: reúnen los gastos de un rango, pasan por revisión y aprobación; al aprobarse nace el documento CCH que paga Tesorería. */
@Injectable()
export class RendicionesHandler {
  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly sql: AlmacenSql,
    private readonly ledger: InventarioLedger,
    private readonly gastos: GastosHandler,
    private readonly pagos: SincronizarPagosService,
  ) {}

  async listar(idFondo?: number): Promise<RendicionDto[]> {
    await this.pagos.sincronizar();
    return this.mapear(await this.leer(idFondo ?? 0, 0));
  }

  async detalle(id: number): Promise<RendicionDetalleDto> {
    await this.pagos.sincronizar();
    const fila = await this.fila(id);
    const q = sqlTag(this.sql);
    const ids = await q.rows<{ id: number }>({ id: I })`SELECT id FROM caja_gasto WHERE id_rendicion = ${id}::int ORDER BY fecha, id`;
    const todos = await this.gastos.listar(fila.id_fondo);
    const orden = new Map(ids.map((x, i) => [x.id, i]));
    const gastos = todos.filter((g) => orden.has(g.id)).sort((a, b) => (orden.get(a.id) ?? 0) - (orden.get(b.id) ?? 0));
    const [rend] = await this.mapear([fila]);
    return { ...rend, gastos };
  }

  private async mapear(filas: FilaRendicion[]): Promise<RendicionDto[]> {
    const conDoc = filas.filter((f) => f.id_documento !== null && (f.estado === 'APROBADA' || f.estado === 'PAGADA'));
    const saldos = await saldosPago(this.sql, conDoc.map((f) => Number(f.id_documento)));
    return filas.map((f) => {
      const s = f.id_documento === null ? undefined : saldos.get(f.id_documento);
      const pago: EstadoPago | null = s && f.doc_total !== null && f.estado !== 'BORRADOR' ? estadoPago(false, Number(f.doc_total), 0, s) : null;
      return {
        id: f.id,
        numero: f.numero,
        id_fondo: f.id_fondo,
        responsable: f.responsable,
        area: f.area,
        empresa: f.empresa,
        monto_fondo: r2(Number(f.monto_fondo)).toFixed(2),
        desde: f.desde,
        hasta: f.hasta,
        estado: f.estado,
        comentario: f.comentario,
        total: r2(Number(f.total)).toFixed(2),
        cantidad_gastos: f.cantidad,
        elaborado_por: f.elaborado_por,
        aprobado_por: f.aprobado_por,
        fecha_aprobacion: dia(f.aprobado_en),
        pagado_por: f.pagado_por,
        fecha_pago: dia(f.pagado_en),
        fecha_creacion: dia(f.creado) ?? f.creado,
        numero_documento: f.numero_documento,
        estado_pago: pago,
      };
    });
  }

  async crear(dto: ArmarRendicionDto, user?: AuthUser): Promise<RendicionDto> {
    const quien = user?.usuario ?? 'SISTEMA';
    if (dto.desde > dto.hasta) throw new BadRequestException('La fecha «desde» no puede ser posterior a «hasta»');
    const id = await this.db.transaction(async (tx) => {
      const q = sqlTag(this.sql);
      const [f] = await q.rows<{ estado: string }>({ estado: T }, tx)`SELECT estado::text AS estado FROM caja_fondo WHERE id = ${dto.id_fondo}::int FOR UPDATE`;
      if (!f) throw new NotFoundException(`El fondo ${dto.id_fondo} no existe`);
      if (f.estado !== 'ABIERTO') throw new ConflictException('El fondo está cerrado');
      const lista = await q.rows<{ id: number }>({ id: I }, tx)`
        SELECT id FROM caja_gasto
         WHERE id_fondo = ${dto.id_fondo}::int AND id_rendicion IS NULL AND NOT repuesto AND fecha BETWEEN ${dto.desde}::date AND ${dto.hasta}::date
         FOR UPDATE`;
      if (lista.length === 0) throw new ConflictException('No hay gastos sin rendir en ese rango de fechas');
      const existentes = await q.rows<{ numero: string }>({ numero: T }, tx)`SELECT numero::text AS numero FROM caja_rendicion`;
      const numero = siguienteNumeroRendicion(existentes.map((e) => e.numero));
      const [r] = await q.rows<{ id: number }>({ id: I }, tx)`
        INSERT INTO caja_rendicion (numero, id_fondo, desde, hasta, elaborado_por)
        VALUES (${numero}::text, ${dto.id_fondo}::int, ${dto.desde}::date, ${dto.hasta}::date, ${quien}::text) RETURNING id`;
      await q.run(tx)`
        UPDATE caja_gasto SET id_rendicion = ${r.id}::int
         WHERE id_fondo = ${dto.id_fondo}::int AND id_rendicion IS NULL AND NOT repuesto AND fecha BETWEEN ${dto.desde}::date AND ${dto.hasta}::date`;
      return r.id;
    });
    const [r] = await this.mapear([await this.fila(id)]);
    return r;
  }

  /** Enviar, observar, aprobar o anular: valida el estado actual y aplica lo que corresponde. Pagar lo hace Tesorería con el documento CCH. */
  async cambiar(id: number, accion: Exclude<AccionRendicion, 'pagar'>, user?: AuthUser, comentario?: string): Promise<RendicionDto> {
    const quien = user?.usuario ?? 'SISTEMA';
    await this.pagos.sincronizar();
    await this.db.transaction(async (tx) => {
      const q = sqlTag(this.sql);
      const [r] = await q.rows<{ estado: EstadoRendicion; id_fondo: number; numero: string; id_documento: number | null }>(
        { estado: T, id_fondo: I, numero: T, id_documento: IN },
        tx,
      )`SELECT estado::text AS estado, id_fondo, numero::text AS numero, id_documento_origen AS id_documento FROM caja_rendicion WHERE id = ${id}::int FOR UPDATE`;
      if (!r) throw new NotFoundException(`La rendición ${id} no existe`);
      const t = transicion(r.estado, accion);
      if ('error' in t) throw new ConflictException(t.error);
      switch (accion) {
        case 'enviar':
          await q.run(tx)`UPDATE caja_rendicion SET estado = 'EN_REVISION', comentario = NULL WHERE id = ${id}::int`;
          break;
        case 'observar':
          await q.run(tx)`UPDATE caja_rendicion SET estado = 'OBSERVADA', comentario = ${(comentario ?? '').trim()}::text WHERE id = ${id}::int`;
          break;
        case 'aprobar':
          await this.aprobar(id, r.id_fondo, r.numero, quien, tx);
          break;
        case 'anular':
          if (r.id_documento !== null) await this.anularDocumento(r.id_documento, r.numero, tx);
          await this.liberarGastos(id, tx);
          await q.run(tx)`UPDATE caja_rendicion SET estado = 'ANULADA', comentario = ${(comentario ?? '').trim()}::text WHERE id = ${id}::int`;
          break;
      }
    });
    const [r] = await this.mapear([await this.fila(id)]);
    return r;
  }

  /** Aprueba y genera el documento CCH (sin IGV, a nombre del responsable del fondo) que entra al circuito de pagos de Tesorería. */
  private async aprobar(id: number, idFondo: number, numero: string, quien: string, tx: Tx): Promise<void> {
    const q = sqlTag(this.sql);
    const [d] = await q.rows<{ total: string; responsable: string; id_trabajador: number; obras: number; id_obra: number | null }>(
      { total: T, responsable: T, id_trabajador: I, obras: I, id_obra: IN },
      tx,
    )`
      SELECT COALESCE(SUM(g.monto), 0)::text AS total, COALESCE(MAX(a."Anexo"), 'responsable')::text AS responsable, MAX(f.id_trabajador) AS id_trabajador,
             COUNT(DISTINCT g.id_centro_costo)::int AS obras, MAX(g.id_centro_costo) AS id_obra
        FROM caja_gasto g JOIN caja_fondo f ON f.id = g.id_fondo LEFT JOIN anexos a ON a.id = f.id_trabajador
       WHERE g.id_rendicion = ${id}::int AND f.id = ${idFondo}::int`;
    const total = Number(d.total);
    if (!(total > 0)) throw new ConflictException('La rendición no tiene importe: no se puede aprobar');
    // Si todos los gastos son de una misma obra, el documento queda en ese centro de costos; si son varias, queda sin obra.
    const doc = await insertarDocumentoOrigen(this.sql, this.ledger, tx, {
      clase: 'CAJA_CHICA',
      tipoOc: null,
      idCentroCosto: d.obras === 1 ? d.id_obra : null,
      idFase: null,
      idArea: null,
      idAnexo: d.id_trabajador,
      idCategoria: null,
      fechaEmision: hoyLima(),
      formaPago: null,
      monedaId: 'PEN',
      monedaSimbolo: 'S/',
      monto: total,
      afectoIgv: false,
      diasCredito: null,
      fechaVencimiento: null,
      comentarios: `Rendición de caja chica ${numero} · fondo de ${d.responsable}`,
      idRequerimiento: null,
      idCotizacion: null,
      lineas: [],
    });
    await q.run(tx)`
      UPDATE caja_rendicion
         SET estado = 'APROBADA', comentario = NULL, aprobado_por = ${quien}::text, aprobado_en = now(),
             id_documento_origen = ${doc.id}::int, numero_documento = ${doc.numero_documento}::text
       WHERE id = ${id}::int`;
  }

  /** Anular una rendición aprobada anula su documento CCH, siempre que Tesorería aún no lo haya programado ni pagado. */
  private async anularDocumento(idDocumento: number, numero: string, tx: Tx): Promise<void> {
    const s = (await saldosPago(this.sql, [idDocumento], tx)).get(idDocumento);
    if (s && (s.PROVEEDOR.pagado > 0 || s.PROVEEDOR.programado > 0)) {
      throw new ConflictException('El documento CCH ya tiene un pago programado o pagado en Tesorería: anule primero ese pago');
    }
    await sqlTag(this.sql).run(tx)`
      UPDATE "documentosOrigen" SET estado = 'ANULADO', comentarios = COALESCE(comentarios || E'\n', '') || ${`ANULADO: se anuló la rendición ${numero}`}::text
       WHERE id = ${idDocumento}::int`;
  }

  /** Solo una rendición en borrador se elimina; sus gastos vuelven a quedar sin rendir. */
  async eliminar(id: number): Promise<{ deleted: boolean; id: number }> {
    await this.db.transaction(async (tx) => {
      const q = sqlTag(this.sql);
      const [r] = await q.rows<{ estado: EstadoRendicion }>({ estado: T }, tx)`SELECT estado::text AS estado FROM caja_rendicion WHERE id = ${id}::int FOR UPDATE`;
      if (!r) throw new NotFoundException(`La rendición ${id} no existe`);
      if (r.estado !== 'BORRADOR') throw new ConflictException('Solo se elimina una rendición en borrador. Las demás se anulan.');
      await this.liberarGastos(id, tx);
      await q.run(tx)`DELETE FROM caja_rendicion WHERE id = ${id}::int`;
    });
    return { deleted: true, id };
  }

  private async liberarGastos(id: number, tx: Tx): Promise<void> {
    await sqlTag(this.sql).run(tx)`UPDATE caja_gasto SET id_rendicion = NULL WHERE id_rendicion = ${id}::int`;
  }

  /** Rendiciones de un fondo (`id` = 0) o una sola (`idFondo` = 0). */
  private leer(idFondo: number, id: number): Promise<FilaRendicion[]> {
    const q = sqlTag(this.sql);
    return q.rows<FilaRendicion>(SPEC)`
      SELECT r.id, r.numero::text AS numero, r.id_fondo, f.id_trabajador, COALESCE(a."Anexo", 'Trabajador ' || f.id_trabajador::text)::text AS responsable, ar.nombre::text AS area,
             f.empresa::text AS empresa, f.monto_entregado::text AS monto_fondo, r.desde::text AS desde, r.hasta::text AS hasta, r.estado::text AS estado, r.comentario::text AS comentario,
             COALESCE((SELECT SUM(g.monto) FROM caja_gasto g WHERE g.id_rendicion = r.id), 0)::text AS total,
             (SELECT COUNT(*) FROM caja_gasto g WHERE g.id_rendicion = r.id)::int AS cantidad,
             r.elaborado_por::text AS elaborado_por, r.aprobado_por::text AS aprobado_por, r.aprobado_en::text AS aprobado_en,
             r.pagado_por::text AS pagado_por, r.pagado_en::text AS pagado_en, r.created_at::text AS creado,
             r.id_documento_origen AS id_documento, r.numero_documento::text AS numero_documento, d.total::text AS doc_total
        FROM caja_rendicion r JOIN caja_fondo f ON f.id = r.id_fondo LEFT JOIN anexos a ON a.id = f.id_trabajador
             LEFT JOIN trabajador t ON t.id_anexo = f.id_trabajador LEFT JOIN area ar ON ar.id = t.id_area
             LEFT JOIN "documentosOrigen" d ON d.id = r.id_documento_origen
       WHERE (${idFondo}::int = 0 OR r.id_fondo = ${idFondo}::int) AND (${id}::int = 0 OR r.id = ${id}::int) ORDER BY r.id DESC`;
  }

  private async fila(id: number): Promise<FilaRendicion> {
    const [f] = await this.leer(0, id);
    if (!f) throw new NotFoundException(`La rendición ${id} no existe`);
    return f;
  }
}
