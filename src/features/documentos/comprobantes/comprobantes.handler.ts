import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { AuthUser } from '../../../platform/auth/jwt/auth-user.js';
import { borrarDeCarpeta, normalizarNombre, rutaEnCarpeta } from '../../../platform/archivos/archivos.js';
import { pageParams, toPaginated, type Paginated } from '../../../platform/db/pagination.js';
import { DB, type Database } from '../../../prisma/prisma.module.js';
import { AlmacenSql, B, I, IN, T, TN, sqlTag } from '../../almacen/shared/almacen-sql.js';
import { hoyLima } from '../../operaciones-obra/shared/obra-shared.js';
import type {
  ActualizarComprobanteDto,
  AnularComprobanteDto,
  ComprobanteCajaChicaDto,
  ComprobanteDto,
  CrearComprobanteDto,
  ListaComprobantesQueryDto,
  ResumenComprobantesDto,
  ResumenComprobantesQueryDto,
  CajaChicaQueryDto,
} from './comprobantes.dto.js';
import { actualizarComprobante, anularComprobante, crearComprobante } from './comprobantes.core.js';
import {
  ARCHIVOS_MAXIMOS,
  ETIQUETA_TIPO,
  errorDeFecha,
  esTipoComprobante,
  importeFirmado,
  unirNumero,
  type TipoComprobante,
} from './comprobantes.reglas.js';
import { carpetaComprobante } from './comprobantes.storage.js';

export interface ArchivoSubido {
  originalname: string;
  filename: string;
  size: number;
}

const SPEC = {
  id: I,
  id_documento_origen: I,
  numero_orden: TN,
  clase_documento: TN,
  id_proveedor: IN,
  proveedor: TN,
  id_centro_costo: IN,
  centro_costo: TN,
  id_almacen_documento: IN,
  numero_ingreso: TN,
  id_valorizacion: IN,
  numero_valorizacion: TN,
  tipo: T,
  serie: T,
  numero: T,
  fecha_emision: T,
  anio: I,
  importe: TN,
  estado: T,
  observaciones: TN,
  motivo_anulacion: TN,
  registrado_por: T,
  created_at: T,
  n_archivos: I,
} as const;

type Fila = Record<keyof typeof SPEC, unknown>;

@Injectable()
export class ComprobantesHandler {
  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly sql: AlmacenSql,
  ) {}

  // ---------------------------------------------------------------- lectura

  async listar(query: ListaComprobantesQueryDto): Promise<Paginated<ComprobanteDto>> {
    const { page, pageSize, offset } = pageParams(query);
    const f = filtros(query);
    const q = sqlTag(this.sql);
    const [cuenta] = await q.rows<{ total: number }>({ total: I })`
      SELECT count(*)::int AS total
        FROM comprobante c
        JOIN "documentosOrigen" o ON o.id = c.id_documento_origen
        LEFT JOIN anexos pr ON pr.id = o.id_anexo
       WHERE c.fecha_emision >= ${f.desde}::date AND c.fecha_emision <= ${f.hasta}::date
         AND (${f.cc}::int = 0 OR o.id_centro_costo = ${f.cc}::int)
         AND (${f.prov}::int = 0 OR c.id_proveedor = ${f.prov}::int)
         AND (${f.orden}::int = 0 OR c.id_documento_origen = ${f.orden}::int)
         AND (${f.ingreso}::int = 0 OR c.id_almacen_documento = ${f.ingreso}::int)
         AND (${f.cuota}::int = 0 OR c.id_valorizacion = ${f.cuota}::int)
         AND (${f.tipo}::text = '' OR c.tipo::text = ${f.tipo}::text)
         AND (${f.estado}::text = '' OR c.estado::text = ${f.estado}::text)
         AND (${f.sinArchivo}::boolean = false OR NOT EXISTS (SELECT 1 FROM comprobante_archivo a WHERE a.id_comprobante = c.id))
         AND (${f.busca}::text = '' OR c.serie ILIKE ${f.patron}::text OR c.numero ILIKE ${f.patron}::text
              OR concat_ws('-', NULLIF(c.serie, ''), c.numero) ILIKE ${f.patron}::text
              OR COALESCE(o.numero_documento, o.numero_oc, '') ILIKE ${f.patron}::text
              OR COALESCE(pr."NombreComercial", pr."Anexo", '') ILIKE ${f.patron}::text)`;
    const filas = await this.consultar(f, pageSize, offset);
    const archivos = await this.archivosDe(filas.map((x) => Number(x.id)));
    return toPaginated(
      filas.map((x) => aDto(x, archivos.get(Number(x.id)) ?? [])),
      cuenta.total,
      page,
      pageSize,
    );
  }

  async obtener(id: number): Promise<ComprobanteDto> {
    const [fila] = await this.consultar({ ...filtros({}), id }, 1, 0);
    if (!fila) throw new NotFoundException(`Comprobante ${id} no encontrado`);
    const archivos = await this.archivosDe([id]);
    return aDto(fila, archivos.get(id) ?? []);
  }

  /** Una sola consulta para la lista y el detalle (`sqlTag` no admite fragmentos): `f.id` = 0 no filtra por comprobante. */
  private consultar(f: ReturnType<typeof filtros>, limite: number, desplazamiento: number): Promise<Fila[]> {
    return sqlTag(this.sql).rows<Fila>(SPEC)`
      SELECT c.id, c.id_documento_origen, COALESCE(NULLIF(o.numero_documento, ''), NULLIF(o.numero_oc, ''))::text AS numero_orden,
             o.clase_documento::text AS clase_documento, c.id_proveedor, COALESCE(pr."NombreComercial", pr."Anexo")::text AS proveedor,
             o.id_centro_costo, cc.centro_costo::text AS centro_costo,
             c.id_almacen_documento, ad.numero::text AS numero_ingreso,
             c.id_valorizacion, v.numero_documento::text AS numero_valorizacion,
             c.tipo::text AS tipo, c.serie::text AS serie, c.numero::text AS numero, c.fecha_emision::text AS fecha_emision, c.anio,
             c.importe::text AS importe, c.estado::text AS estado, c.observaciones, c.motivo_anulacion, c.registrado_por::text AS registrado_por,
             c.created_at::text AS created_at,
             (SELECT count(*)::int FROM comprobante_archivo a WHERE a.id_comprobante = c.id) AS n_archivos
        FROM comprobante c
        JOIN "documentosOrigen" o ON o.id = c.id_documento_origen
        LEFT JOIN anexos pr ON pr.id = o.id_anexo
        LEFT JOIN "CentroCostos" cc ON cc.id = o.id_centro_costo
        LEFT JOIN almacen_documento ad ON ad.id = c.id_almacen_documento
        LEFT JOIN valorizacion v ON v.id = c.id_valorizacion
       WHERE (${f.id}::int = 0 OR c.id = ${f.id}::int)
         AND c.fecha_emision >= ${f.desde}::date AND c.fecha_emision <= ${f.hasta}::date
         AND (${f.cc}::int = 0 OR o.id_centro_costo = ${f.cc}::int)
         AND (${f.prov}::int = 0 OR c.id_proveedor = ${f.prov}::int)
         AND (${f.orden}::int = 0 OR c.id_documento_origen = ${f.orden}::int)
         AND (${f.ingreso}::int = 0 OR c.id_almacen_documento = ${f.ingreso}::int)
         AND (${f.cuota}::int = 0 OR c.id_valorizacion = ${f.cuota}::int)
         AND (${f.tipo}::text = '' OR c.tipo::text = ${f.tipo}::text)
         AND (${f.estado}::text = '' OR c.estado::text = ${f.estado}::text)
         AND (${f.sinArchivo}::boolean = false OR NOT EXISTS (SELECT 1 FROM comprobante_archivo a WHERE a.id_comprobante = c.id))
         AND (${f.busca}::text = '' OR c.serie ILIKE ${f.patron}::text OR c.numero ILIKE ${f.patron}::text
              OR concat_ws('-', NULLIF(c.serie, ''), c.numero) ILIKE ${f.patron}::text
              OR COALESCE(o.numero_documento, o.numero_oc, '') ILIKE ${f.patron}::text
              OR COALESCE(pr."NombreComercial", pr."Anexo", '') ILIKE ${f.patron}::text)
       ORDER BY c.fecha_emision DESC, c.id DESC
       LIMIT ${limite}::int OFFSET ${desplazamiento}::int`;
  }

  private async archivosDe(ids: number[]): Promise<Map<number, ComprobanteDto['archivos']>> {
    const mapa = new Map<number, ComprobanteDto['archivos']>();
    if (ids.length === 0) return mapa;
    const csv = ids.join(',');
    const filas = await sqlTag(this.sql).rows<{ id: number; id_comprobante: number; nombre: string; bytes: number }>({ id: I, id_comprobante: I, nombre: T, bytes: I })`
      SELECT id, id_comprobante, nombre::text AS nombre, bytes FROM comprobante_archivo
       WHERE id_comprobante = ANY(string_to_array(${csv}::text, ',')::int[]) ORDER BY id`;
    for (const a of filas) {
      const lista = mapa.get(a.id_comprobante) ?? [];
      lista.push({ id: a.id, nombre: a.nombre, bytes: a.bytes });
      mapa.set(a.id_comprobante, lista);
    }
    return mapa;
  }

  // ---------------------------------------------------------------- escritura

  async registrar(dto: CrearComprobanteDto, user: AuthUser | undefined): Promise<ComprobanteDto> {
    const tipo = this.tipoValido(dto.tipo);
    const errFecha = errorDeFecha(dto.fecha_emision, hoyLima());
    if (errFecha) throw new BadRequestException(errFecha);
    const id = await this.db.transaction(async (tx) => {
      await this.exigirVinculos(tx, dto.id_documento_origen, dto.id_almacen_documento, dto.id_valorizacion);
      const r = await crearComprobante(
        this.sql,
        tx,
        {
          idDocumentoOrigen: dto.id_documento_origen,
          idAlmacenDocumento: dto.id_almacen_documento ?? null,
          idValorizacion: dto.id_valorizacion ?? null,
          tipo,
          serie: dto.serie,
          numero: dto.numero,
          fechaEmision: dto.fecha_emision,
          importe: dto.importe ?? null,
          observaciones: dto.observaciones ?? null,
          registradoPor: user?.usuario ?? 'SISTEMA',
        },
        { exigirImporte: true },
      );
      return r.id;
    });
    return this.obtener(id);
  }

  async actualizar(id: number, dto: ActualizarComprobanteDto): Promise<ComprobanteDto> {
    const tipo = this.tipoValido(dto.tipo);
    const errFecha = errorDeFecha(dto.fecha_emision, hoyLima());
    if (errFecha) throw new BadRequestException(errFecha);
    await this.db.transaction(async (tx) => {
      await actualizarComprobante(this.sql, tx, id, {
        tipo,
        serie: dto.serie,
        numero: dto.numero,
        fechaEmision: dto.fecha_emision,
        importe: dto.importe ?? null,
        observaciones: dto.observaciones ?? null,
      });
    });
    return this.obtener(id);
  }

  async anular(id: number, dto: AnularComprobanteDto, user: AuthUser | undefined): Promise<ComprobanteDto> {
    await this.db.transaction(async (tx) => {
      await anularComprobante(this.sql, tx, id, dto.motivo, user?.usuario ?? 'SISTEMA');
    });
    return this.obtener(id);
  }

  private tipoValido(tipo: string): TipoComprobante {
    if (!esTipoComprobante(tipo)) throw new BadRequestException(`Tipo de comprobante no válido: ${tipo}`);
    return tipo;
  }

  /** El ingreso y la cuota, si vienen, deben pertenecer a la misma orden (RN-18). */
  private async exigirVinculos(tx: Parameters<Parameters<Database['transaction']>[0]>[0], idOrden: number, idIngreso?: number, idCuota?: number): Promise<void> {
    const q = sqlTag(this.sql);
    if (idIngreso) {
      const [d] = await q.rows<{ ok: boolean }>({ ok: B }, tx)`
        SELECT (id_orden_compra = ${idOrden}::int AND naturaleza::text = 'INGRESO' AND motivo::text = 'COMPRA') AS ok FROM almacen_documento WHERE id = ${idIngreso}::int`;
      if (!d) throw new NotFoundException(`Ingreso ${idIngreso} no encontrado`);
      if (!d.ok) throw new ConflictException({ codigo: 'INGRESO_DE_OTRA_ORDEN', message: 'El ingreso no pertenece a esa orden' });
    }
    if (idCuota) {
      const [d] = await q.rows<{ ok: boolean }>({ ok: B }, tx)`
        SELECT (c.id_documento_origen = ${idOrden}::int) AS ok FROM valorizacion v JOIN contrato_valorizacion c ON c.id = v.id_contrato WHERE v.id = ${idCuota}::int`;
      if (!d) throw new NotFoundException(`Cuota ${idCuota} no encontrada`);
      if (!d.ok) throw new ConflictException({ codigo: 'CUOTA_DE_OTRA_ORDEN', message: 'La cuota no pertenece a esa orden' });
    }
  }

  // ---------------------------------------------------------------- archivos

  async adjuntar(id: number, file: ArchivoSubido | undefined, user: AuthUser | undefined): Promise<ComprobanteDto> {
    if (!file) throw new BadRequestException('Adjunte la foto o el PDF en el campo «archivo»');
    const clave = `${carpetaComprobante(id)}/${file.filename}`;
    try {
      await this.db.transaction(async (tx) => {
        const q = sqlTag(this.sql);
        const [c] = await q.rows<{ estado: string; n: number }>({ estado: T, n: I }, tx)`
          SELECT estado::text AS estado, (SELECT count(*)::int FROM comprobante_archivo WHERE id_comprobante = ${id}::int) AS n
            FROM comprobante WHERE id = ${id}::int FOR UPDATE`;
        if (!c) throw new NotFoundException(`Comprobante ${id} no encontrado`);
        if (c.estado !== 'VIGENTE') throw new ConflictException({ codigo: 'COMPROBANTE_ANULADO', message: 'El comprobante está anulado' });
        if (c.n >= ARCHIVOS_MAXIMOS) {
          throw new ConflictException({ codigo: 'ARCHIVOS_MAXIMOS', message: `Un comprobante admite hasta ${ARCHIVOS_MAXIMOS} archivos` });
        }
        await q.run(tx)`
          INSERT INTO comprobante_archivo (id_comprobante, archivo_url, nombre, bytes, registrado_por)
          VALUES (${id}::int, ${clave}::text, ${normalizarNombre(file.originalname).slice(-200)}::text, ${file.size}::int, ${user?.usuario ?? 'SISTEMA'}::text)`;
      });
    } catch (e) {
      await borrarDeCarpeta(carpetaComprobante(id), clave);
      throw e;
    }
    return this.obtener(id);
  }

  async archivo(id: number, idArchivo: number): Promise<{ ruta: string; nombre: string }> {
    const a = await this.filaArchivo(id, idArchivo);
    return { ruta: rutaEnCarpeta(carpetaComprobante(id), a.url), nombre: a.nombre };
  }

  async quitarArchivo(id: number, idArchivo: number): Promise<ComprobanteDto> {
    const a = await this.filaArchivo(id, idArchivo);
    await this.db.transaction(async (tx) => {
      const q = sqlTag(this.sql);
      const [c] = await q.rows<{ estado: string }>({ estado: T }, tx)`SELECT estado::text AS estado FROM comprobante WHERE id = ${id}::int FOR UPDATE`;
      if (!c) throw new NotFoundException(`Comprobante ${id} no encontrado`);
      if (c.estado !== 'VIGENTE') throw new ConflictException({ codigo: 'COMPROBANTE_ANULADO', message: 'El comprobante está anulado' });
      await q.run(tx)`DELETE FROM comprobante_archivo WHERE id = ${idArchivo}::int AND id_comprobante = ${id}::int`;
    });
    await borrarDeCarpeta(carpetaComprobante(id), a.url);
    return this.obtener(id);
  }

  private async filaArchivo(id: number, idArchivo: number): Promise<{ url: string; nombre: string }> {
    const [a] = await sqlTag(this.sql).rows<{ url: string; nombre: string }>({ url: T, nombre: T })`
      SELECT archivo_url::text AS url, nombre::text AS nombre FROM comprobante_archivo WHERE id = ${idArchivo}::int AND id_comprobante = ${id}::int`;
    if (!a) throw new NotFoundException('El archivo no existe en ese comprobante');
    return a;
  }

  // ---------------------------------------------------------------- tablero y caja chica

  async resumen(query: ResumenComprobantesQueryDto): Promise<ResumenComprobantesDto> {
    const desde = query.desde ?? '1900-01-01';
    const hasta = query.hasta ?? '9999-12-31';
    const cc = query.id_centro_costo ?? 0;
    const q = sqlTag(this.sql);
    const GRUPO = { clave: T, etiqueta: T, cantidad: I, importe: T };
    const por_mes = await q.rows<{ clave: string; etiqueta: string; cantidad: number; importe: string }>(GRUPO)`
      SELECT to_char(c.fecha_emision, 'YYYY-MM') AS clave, to_char(c.fecha_emision, 'YYYY-MM') AS etiqueta, count(*)::int AS cantidad,
             COALESCE(sum(CASE WHEN c.tipo::text = 'NOTA_CREDITO' THEN -c.importe ELSE c.importe END), 0)::text AS importe
        FROM comprobante c JOIN "documentosOrigen" o ON o.id = c.id_documento_origen
       WHERE c.estado::text = 'VIGENTE' AND c.fecha_emision >= ${desde}::date AND c.fecha_emision <= ${hasta}::date
         AND (${cc}::int = 0 OR o.id_centro_costo = ${cc}::int)
       GROUP BY 1 ORDER BY 1`;
    const por_obra = await q.rows<{ clave: string; etiqueta: string; cantidad: number; importe: string }>(GRUPO)`
      SELECT COALESCE(o.id_centro_costo, 0)::text AS clave, COALESCE(cc.centro_costo, 'SIN CENTRO DE COSTOS')::text AS etiqueta, count(*)::int AS cantidad,
             COALESCE(sum(CASE WHEN c.tipo::text = 'NOTA_CREDITO' THEN -c.importe ELSE c.importe END), 0)::text AS importe
        FROM comprobante c JOIN "documentosOrigen" o ON o.id = c.id_documento_origen LEFT JOIN "CentroCostos" cc ON cc.id = o.id_centro_costo
       WHERE c.estado::text = 'VIGENTE' AND c.fecha_emision >= ${desde}::date AND c.fecha_emision <= ${hasta}::date
         AND (${cc}::int = 0 OR o.id_centro_costo = ${cc}::int)
       GROUP BY 1, 2 ORDER BY 3 DESC, 2 LIMIT 100`;
    const por_tipo = await q.rows<{ clave: string; etiqueta: string; cantidad: number; importe: string }>(GRUPO)`
      SELECT c.tipo::text AS clave, c.tipo::text AS etiqueta, count(*)::int AS cantidad,
             COALESCE(sum(CASE WHEN c.tipo::text = 'NOTA_CREDITO' THEN -c.importe ELSE c.importe END), 0)::text AS importe
        FROM comprobante c JOIN "documentosOrigen" o ON o.id = c.id_documento_origen
       WHERE c.estado::text = 'VIGENTE' AND c.fecha_emision >= ${desde}::date AND c.fecha_emision <= ${hasta}::date
         AND (${cc}::int = 0 OR o.id_centro_costo = ${cc}::int)
       GROUP BY 1 ORDER BY 1`;
    const sinComprobante = await q.rows<{ id: number; numero_orden: string | null; proveedor: string | null; centro_costo: string | null; pagado: string; ultimo_pago: string | null }>(
      { id: I, numero_orden: TN, proveedor: TN, centro_costo: TN, pagado: T, ultimo_pago: TN },
    )`
      SELECT o.id, COALESCE(NULLIF(o.numero_documento, ''), NULLIF(o.numero_oc, ''))::text AS numero_orden,
             COALESCE(pr."NombreComercial", pr."Anexo")::text AS proveedor, cc.centro_costo::text AS centro_costo,
             sum(p.monto)::text AS pagado, max(p.fecha_pago)::text AS ultimo_pago
        FROM pago p
        JOIN "documentosOrigen" o ON o.id = p.id_documento_origen
        LEFT JOIN anexos pr ON pr.id = o.id_anexo
        LEFT JOIN "CentroCostos" cc ON cc.id = o.id_centro_costo
       WHERE p.estado::text = 'REGISTRADO' AND o.estado::text <> 'ANULADO' AND o.interna = false
         AND p.fecha_pago >= ${desde}::date AND p.fecha_pago <= ${hasta}::date
         AND (${cc}::int = 0 OR o.id_centro_costo = ${cc}::int)
         AND NOT EXISTS (SELECT 1 FROM comprobante c WHERE c.id_documento_origen = o.id AND c.estado::text = 'VIGENTE' AND c.tipo::text IN ('FACTURA', 'BOLETA', 'RECIBO_HONORARIOS'))
       GROUP BY o.id, 2, 3, 4 ORDER BY max(p.fecha_pago) DESC, o.id DESC LIMIT 200`;
    const aGrupo = (g: { clave: string; etiqueta: string; cantidad: number; importe: string }) => ({
      clave: g.clave,
      etiqueta: g.etiqueta in ETIQUETA_TIPO ? ETIQUETA_TIPO[g.etiqueta as TipoComprobante] : g.etiqueta,
      cantidad: g.cantidad,
      importe: Number(g.importe),
    });
    const tipos = por_tipo.map(aGrupo);
    return {
      por_mes: por_mes.map(aGrupo),
      por_obra: por_obra.map(aGrupo),
      por_tipo: tipos,
      total_importe: tipos.reduce((a, g) => a + g.importe, 0),
      total_comprobantes: tipos.reduce((a, g) => a + g.cantidad, 0),
      pagadas_sin_comprobante: sinComprobante.map((s) => ({
        id_documento_origen: s.id,
        numero_orden: s.numero_orden,
        proveedor: s.proveedor,
        centro_costo: s.centro_costo,
        pagado: Number(s.pagado),
        ultimo_pago: s.ultimo_pago,
      })),
    };
  }

  /** Comprobantes de los gastos de caja chica y fondo fijo, solo lectura (RN-21). */
  async cajaChica(query: CajaChicaQueryDto): Promise<ComprobanteCajaChicaDto[]> {
    const desde = query.desde ?? '1900-01-01';
    const hasta = query.hasta ?? '9999-12-31';
    const cc = query.id_centro_costo ?? 0;
    const filas = await sqlTag(this.sql).rows<{
      id: number; fecha: string; tipo: string | null; comprobante: string | null; proveedor: string | null; monto: string;
      id_centro_costo: number | null; centro_costo: string | null; tipo_fondo: string; n: number;
    }>({ id: I, fecha: T, tipo: TN, comprobante: TN, proveedor: TN, monto: T, id_centro_costo: IN, centro_costo: TN, tipo_fondo: T, n: I })`
      SELECT g.id, g.fecha::text AS fecha, g.tipo_comprobante::text AS tipo, g.comprobante::text AS comprobante,
             COALESCE(g.proveedor_nombre, g.proveedor_ruc)::text AS proveedor, g.monto::text AS monto, g.id_centro_costo,
             COALESCE((SELECT string_agg(DISTINCT c2.centro_costo, ' · ') FROM caja_gasto_reparto rp JOIN "CentroCostos" c2 ON c2.id = rp.id_centro_costo WHERE rp.id_gasto = g.id),
                      cc.centro_costo)::text AS centro_costo,
             f.tipo::text AS tipo_fondo, (SELECT count(*)::int FROM caja_gasto_archivo a WHERE a.id_gasto = g.id) AS n
        FROM caja_gasto g
        JOIN caja_fondo f ON f.id = g.id_fondo
        LEFT JOIN "CentroCostos" cc ON cc.id = g.id_centro_costo
       WHERE g.tipo_comprobante IS NOT NULL AND g.tipo_comprobante::text <> 'SIN_COMPROBANTE'
         AND g.fecha >= ${desde}::date AND g.fecha <= ${hasta}::date AND (${cc}::int = 0 OR EXISTS (SELECT 1 FROM caja_gasto_reparto rp WHERE rp.id_gasto = g.id AND rp.id_centro_costo = ${cc}::int))
       ORDER BY g.fecha DESC, g.id DESC LIMIT 500`;
    return filas.map((g) => ({
      id_gasto: g.id,
      fecha: g.fecha,
      tipo: g.tipo,
      comprobante: g.comprobante,
      proveedor: g.proveedor,
      monto: Number(g.monto),
      id_centro_costo: g.id_centro_costo,
      centro_costo: g.centro_costo,
      tipo_fondo: g.tipo_fondo,
      con_archivo: g.n > 0,
    }));
  }
}

function filtros(q: ListaComprobantesQueryDto) {
  const busca = (q.q ?? '').trim();
  return {
    id: 0,
    desde: q.desde ?? '1900-01-01',
    hasta: q.hasta ?? '9999-12-31',
    cc: q.id_centro_costo ?? 0,
    prov: q.id_proveedor ?? 0,
    orden: q.id_documento_origen ?? 0,
    ingreso: q.id_almacen_documento ?? 0,
    cuota: q.id_valorizacion ?? 0,
    tipo: q.tipo ?? '',
    estado: q.estado ?? '',
    sinArchivo: q.sin_archivo === 'true',
    busca,
    patron: `%${busca.replace(/[%_\\]/g, (m) => `\\${m}`)}%`,
  };
}

function aDto(f: Fila, archivos: ComprobanteDto['archivos']): ComprobanteDto {
  const tipo = String(f.tipo) as TipoComprobante;
  const importe = f.importe === null || f.importe === undefined ? null : Number(f.importe);
  return {
    id: Number(f.id),
    id_documento_origen: Number(f.id_documento_origen),
    numero_orden: (f.numero_orden as string | null) ?? null,
    clase_documento: (f.clase_documento as string | null) ?? null,
    id_proveedor: (f.id_proveedor as number | null) ?? null,
    proveedor: (f.proveedor as string | null) ?? null,
    id_centro_costo: (f.id_centro_costo as number | null) ?? null,
    centro_costo: (f.centro_costo as string | null) ?? null,
    id_almacen_documento: (f.id_almacen_documento as number | null) ?? null,
    numero_ingreso: (f.numero_ingreso as string | null) ?? null,
    id_valorizacion: (f.id_valorizacion as number | null) ?? null,
    numero_valorizacion: (f.numero_valorizacion as string | null) ?? null,
    tipo,
    serie: String(f.serie),
    numero: String(f.numero),
    numero_completo: unirNumero(String(f.serie), String(f.numero)),
    fecha_emision: String(f.fecha_emision),
    anio: Number(f.anio),
    importe: importe === null ? null : importeFirmado(tipo, importe) || importe,
    estado: String(f.estado),
    observaciones: (f.observaciones as string | null) ?? null,
    motivo_anulacion: (f.motivo_anulacion as string | null) ?? null,
    registrado_por: String(f.registrado_por),
    created_at: String(f.created_at),
    archivos,
    sin_archivo: Number(f.n_archivos) === 0,
  };
}
