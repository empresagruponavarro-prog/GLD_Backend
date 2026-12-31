import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { borrarCarpeta, borrarDeCarpeta, normalizarNombre, rutaEnCarpeta } from '../../../platform/archivos/archivos.js';
import type { AuthUser } from '../../../platform/auth/jwt/auth-user.js';
import { DB, type Database } from '../../../prisma/prisma.module.js';
import { AlmacenSql, B, I, IN, T, TN, sqlTag, type Tx } from '../../almacen/shared/almacen-sql.js';
import {
  avisosGasto,
  desglosarIgv,
  errorGasto,
  hoyLima,
  normalizarComprobante,
  normalizarOperacion,
  r2,
  saldoDelFondo,
  type EstadoFondo,
  type MedioPago,
  type TipoComprobante,
  type TipoFondo,
} from '../caja-chica.reglas.js';
import { exigirPaqueteDelCc } from '../../presupuestos/procura/shared/paquete-de-cc.js';
import { contratistasDePaquetes } from '../../valorizaciones/shared/contratistas-de-paquete.js';
import { contratoDeFila, descuentoDeFila, errorReparto, type FilaReparto } from '../reparto.js';
import { AccesoCajaService } from '../shared/acceso-caja.service.js';
import { SincronizarPagosService } from '../shared/sincronizar-pagos.service.js';
import type { CreateGastoDto } from './gastos.dto.js';
import { carpetaGasto } from './gastos.storage.js';

interface FilaGasto {
  id: number;
  id_obra_incidencia: number | null;
  incidencia: string | null;
  id_fondo: number;
  id_rendicion: number | null;
  numero_rendicion: string | null;
  fecha: string;
  monto: string;
  tipo_comprobante: TipoComprobante | null;
  comprobante: string | null;
  medio_pago: MedioPago | null;
  nro_operacion: string | null;
  id_empresa: number | null;
  empresa: string | null;
  id_proveedor: number | null;
  proveedor_ruc: string | null;
  proveedor_nombre: string | null;
  base: string | null;
  igv: string | null;
  es_movilidad: boolean;
  origen: string | null;
  destino_movilidad: string | null;
  motivo_movilidad: string | null;
  descripcion: string;
  id_centro_costo: number | null;
  destino: string;
  nota: string | null;
  sin_evidencia_nota: string | null;
  repuesto: boolean;
  estado_rendicion: string | null;
  cierre_rendicion: string | null;
  operacion_repetida: boolean;
  movilidad_dia: string;
}

export interface EvidenciaDto {
  id: number;
  nombre: string;
  bytes: number;
  es_pdf: boolean;
}

/** Una parte del gasto: obra, paquete y cuánto (plan 23). */
export interface RepartoGastoDto {
  id_centro_costo: number;
  centro_costo: string;
  /** `null` = gasto general de la obra, o un centro de costos sin paquetes. */
  id_ppto_paquete: number | null;
  paquete: string | null;
  /** A quién se le adjudicó el paquete (vacío = sin contratista). */
  contratistas: string[];
  monto: string;
  /** Porcentaje que se descuenta al contratista (0 = no es deducible), su contrato y el importe en soles. */
  porcentaje_deducible: number;
  id_contrato: number | null;
  descuento: string;
  /** Descuento que nació al aprobar la rendición (`null` = todavía no existe). */
  id_deductivo: number | null;
  estado_descuento: 'PENDIENTE' | 'APLICADO' | 'ANULADO' | null;
}

export interface GastoDto {
  id: number;
  id_fondo: number;
  id_rendicion: number | null;
  numero_rendicion: string | null;
  fecha: string;
  monto: string;
  /** `null` solo en gastos anteriores con comprobante (sin clasificar). */
  tipo_comprobante: TipoComprobante | null;
  comprobante: string | null;
  sin_comprobante: boolean;
  medio_pago: MedioPago | null;
  nro_operacion: string | null;
  id_empresa: number | null;
  empresa: string | null;
  id_proveedor: number | null;
  proveedor_ruc: string | null;
  proveedor_nombre: string | null;
  base: string | null;
  igv: string | null;
  es_movilidad: boolean;
  origen: string | null;
  destino_movilidad: string | null;
  motivo_movilidad: string | null;
  descripcion: string;
  id_centro_costo: number | null;
  /** Nombre del centro de costos (en gastos anteriores, el destino escrito a mano). */
  destino: string;
  /** Obras y paquetes entre los que se reparte (vacío solo en gastos anteriores sin centro de costos). */
  reparto: RepartoGastoDto[];
  /** Incidencia de la obra enlazada (fondo fijo) y su código. */
  id_obra_incidencia: number | null;
  incidencia: string | null;
  nota: string | null;
  sin_evidencia_nota: string | null;
  archivos: EvidenciaDto[];
  /** Cosas que conviene revisar; no bloquean. */
  avisos: string[];
  /** `SIN_RENDIR`, `EN_RENDICION` (la rendición aún no se paga) o `REPUESTO`. */
  situacion: 'SIN_RENDIR' | 'EN_RENDICION' | 'REPUESTO';
  /** Estado de la rendición donde está el gasto (`null` si aún no está en una). */
  estado_rendicion: string | null;
  /** Se puede corregir y cambiar sus evidencias: sin rendir, o en una rendición en borrador u observada. */
  editable: boolean;
}

export interface DestinoDto {
  id: number;
  nombre: string;
  id_empresa: number | null;
}

export interface ProveedorDto {
  id: number;
  nombre: string;
  ruc: string | null;
}

/** Archivo recibido por multer (ya guardado en disco). */
export interface ArchivoEvidencia {
  originalname: string;
  filename: string;
  size: number;
}

const SPEC_GASTO = {
  id: I, id_fondo: I, id_rendicion: IN, numero_rendicion: TN, fecha: T, monto: T, tipo_comprobante: TN, comprobante: TN, medio_pago: TN, nro_operacion: TN,
  id_empresa: IN, empresa: TN, id_proveedor: IN, proveedor_ruc: TN, proveedor_nombre: TN, base: TN, igv: TN, es_movilidad: B, origen: TN, destino_movilidad: TN,
  motivo_movilidad: TN, descripcion: T, id_centro_costo: IN, destino: T, nota: TN, sin_evidencia_nota: TN, repuesto: B, estado_rendicion: TN, cierre_rendicion: TN,
  operacion_repetida: B, movilidad_dia: T, id_obra_incidencia: IN, incidencia: TN,
} as const;

const importe = (v: string | null): string | null => (v === null ? null : r2(Number(v)).toFixed(2));

const editable = (g: { repuesto: boolean; id_rendicion: number | null; estado_rendicion: string | null }): boolean =>
  !g.repuesto && (g.id_rendicion === null || g.estado_rendicion === 'BORRADOR' || g.estado_rendicion === 'OBSERVADA');

const NO_EDITABLE = 'El gasto ya está en una rendición enviada: pida que la observen o anúlela para corregirlo';

/** Gastos de caja chica: se anotan boleta por boleta, con sus evidencias, y quedan sin rendir hasta entrar en una rendición. */
@Injectable()
export class GastosHandler {
  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly sql: AlmacenSql,
    private readonly pagos: SincronizarPagosService,
    private readonly acceso: AccesoCajaService,
  ) {}

  async listar(idFondo: number): Promise<GastoDto[]> {
    await this.pagos.sincronizar();
    return this.leer(idFondo, 0);
  }

  /** Gastos de un fondo (`idGasto` = 0) o uno solo (`idFondo` = 0), con sus evidencias y avisos. */
  private async leer(idFondo: number, idGasto: number): Promise<GastoDto[]> {
    const q = sqlTag(this.sql);
    const filas = await q.rows<FilaGasto>(SPEC_GASTO)`
  SELECT g.id, g.id_fondo, g.id_rendicion, r.numero::text AS numero_rendicion, g.fecha::text AS fecha, g.monto::text AS monto,
         g.tipo_comprobante::text AS tipo_comprobante, g.comprobante::text AS comprobante, g.medio_pago::text AS medio_pago, g.nro_operacion::text AS nro_operacion,
         g.id_empresa, e.razon_social::text AS empresa, g.id_proveedor, g.proveedor_ruc::text AS proveedor_ruc, g.proveedor_nombre::text AS proveedor_nombre,
         g.base::text AS base, g.igv::text AS igv, g.es_movilidad, g.origen::text AS origen, g.destino_movilidad::text AS destino_movilidad,
         g.motivo_movilidad::text AS motivo_movilidad, g.descripcion::text AS descripcion, g.id_centro_costo, g.destino::text AS destino,
         g.id_obra_incidencia, (SELECT i.codigo_incidencia FROM obra_incidencias_rfi i WHERE i.id = g.id_obra_incidencia)::text AS incidencia,
         g.nota::text AS nota, g.sin_evidencia_nota::text AS sin_evidencia_nota, g.repuesto, r.estado::text AS estado_rendicion, r.hasta::text AS cierre_rendicion,
         (g.nro_operacion IS NOT NULL AND g.medio_pago IN ('YAPE', 'PLIN')
            AND EXISTS (SELECT 1 FROM caja_gasto o WHERE o.id <> g.id AND o.medio_pago = g.medio_pago AND o.nro_operacion = g.nro_operacion)) AS operacion_repetida,
         (CASE WHEN g.es_movilidad THEN (SELECT COALESCE(SUM(m.monto), 0) FROM caja_gasto m JOIN caja_fondo mf ON mf.id = m.id_fondo
                                          WHERE m.es_movilidad AND m.fecha = g.fecha AND mf.id_trabajador = f.id_trabajador) ELSE 0 END)::text AS movilidad_dia
    FROM caja_gasto g
         JOIN caja_fondo f ON f.id = g.id_fondo
         LEFT JOIN caja_rendicion r ON r.id = g.id_rendicion
         LEFT JOIN empresas e ON e.id_empresa = g.id_empresa
     WHERE (${idFondo}::int = 0 OR g.id_fondo = ${idFondo}::int) AND (${idGasto}::int = 0 OR g.id = ${idGasto}::int)
     ORDER BY g.fecha DESC, g.id DESC`;
    if (filas.length === 0) return [];

    const archivos = await q.rows<{ id: number; id_gasto: number; nombre: string; bytes: number }>({ id: I, id_gasto: I, nombre: T, bytes: I })`
      SELECT a.id, a.id_gasto, a.nombre::text AS nombre, a.bytes
        FROM caja_gasto_archivo a JOIN caja_gasto g ON g.id = a.id_gasto
       WHERE (${idFondo}::int = 0 OR g.id_fondo = ${idFondo}::int) AND (${idGasto}::int = 0 OR g.id = ${idGasto}::int)
       ORDER BY a.id`;
    const porGasto = new Map<number, EvidenciaDto[]>();
    for (const a of archivos) {
      porGasto.set(a.id_gasto, [...(porGasto.get(a.id_gasto) ?? []), { id: a.id, nombre: a.nombre, bytes: a.bytes, es_pdf: a.nombre.toLowerCase().endsWith('.pdf') }]);
    }
    const tope = await this.topeMovilidad();
    const repartos = await this.leerRepartos(idFondo, idGasto);

    return filas.map((f) => {
      const evidencias = porGasto.get(f.id) ?? [];
      const partes = repartos.get(f.id) ?? [];
      return {
        id: f.id,
        id_fondo: f.id_fondo,
        id_rendicion: f.id_rendicion,
        numero_rendicion: f.numero_rendicion,
        fecha: f.fecha,
        monto: r2(Number(f.monto)).toFixed(2),
        tipo_comprobante: f.tipo_comprobante,
        comprobante: f.comprobante,
        sin_comprobante: !f.comprobante,
        medio_pago: f.medio_pago,
        nro_operacion: f.nro_operacion,
        id_empresa: f.id_empresa,
        empresa: f.empresa,
        id_proveedor: f.id_proveedor,
        proveedor_ruc: f.proveedor_ruc,
        proveedor_nombre: f.proveedor_nombre,
        base: importe(f.base),
        igv: importe(f.igv),
        es_movilidad: f.es_movilidad,
        origen: f.origen,
        destino_movilidad: f.destino_movilidad,
        motivo_movilidad: f.motivo_movilidad,
        descripcion: f.descripcion,
        id_centro_costo: f.id_centro_costo,
        destino: f.destino,
        reparto: partes.map(({ id_empresa: _empresa, ...p }) => p),
        id_obra_incidencia: f.id_obra_incidencia,
        incidencia: f.incidencia,
        nota: f.nota,
        sin_evidencia_nota: f.sin_evidencia_nota,
        archivos: evidencias,
        avisos: avisosGasto(f, {
          operacionRepetida: f.operacion_repetida,
          cierreRendicion: f.cierre_rendicion,
          archivos: evidencias.length,
          movilidadDelDia: Number(f.movilidad_dia),
          topeMovilidad: tope,
          otraEmpresa: partes.length > 1 && f.id_empresa !== null && partes.some((p) => p.id_empresa !== null && p.id_empresa !== f.id_empresa),
        }),
        estado_rendicion: f.estado_rendicion,
        situacion: f.repuesto ? ('REPUESTO' as const) : f.id_rendicion === null ? ('SIN_RENDIR' as const) : ('EN_RENDICION' as const),
        editable: editable(f),
      };
    });
  }

  /** Las partes de cada gasto, con el nombre de la obra, del paquete y de su contratista. */
  private async leerRepartos(idFondo: number, idGasto: number): Promise<Map<number, (RepartoGastoDto & { id_empresa: number | null })[]>> {
    const filas = await sqlTag(this.sql).rows<{
      id_gasto: number; id_centro_costo: number; centro_costo: string; id_empresa: number | null; id_ppto_paquete: number | null; paquete: string | null; monto: string;
      porcentaje: string; id_contrato: number | null; id_deductivo: number | null; estado_descuento: RepartoGastoDto['estado_descuento'];
    }>({
      id_gasto: I, id_centro_costo: I, centro_costo: T, id_empresa: IN, id_ppto_paquete: IN, paquete: TN, monto: T, porcentaje: T, id_contrato: IN, id_deductivo: IN,
      estado_descuento: TN,
    })`
      SELECT rp.id_gasto, rp.id_centro_costo, COALESCE(c.centro_costo, 'Centro de costos ' || rp.id_centro_costo::text)::text AS centro_costo, c.id_empresa,
             rp.id_ppto_paquete, pq.nombre::text AS paquete, rp.monto::text AS monto,
             rp.porcentaje_deducible::text AS porcentaje, rp.id_contrato, dd.id AS id_deductivo, dd.estado::text AS estado_descuento
        FROM caja_gasto_reparto rp
             JOIN caja_gasto g ON g.id = rp.id_gasto
             LEFT JOIN "CentroCostos" c ON c.id = rp.id_centro_costo
             LEFT JOIN ppto_paquete pq ON pq.id = rp.id_ppto_paquete
             LEFT JOIN LATERAL (SELECT d.id, d.estado FROM deductivo_proveedor d WHERE d.id_caja_gasto_reparto = rp.id ORDER BY d.id DESC LIMIT 1) dd ON true
       WHERE (${idFondo}::int = 0 OR g.id_fondo = ${idFondo}::int) AND (${idGasto}::int = 0 OR g.id = ${idGasto}::int)
       ORDER BY rp.id_gasto, rp.orden, rp.id`;
    const paquetes = [...new Set(filas.flatMap((f) => (f.id_ppto_paquete === null ? [] : [f.id_ppto_paquete])))];
    const contratistas = await contratistasDePaquetes(this.sql, paquetes);
    const porGasto = new Map<number, (RepartoGastoDto & { id_empresa: number | null })[]>();
    for (const { id_gasto, porcentaje, ...f } of filas) {
      const lista = porGasto.get(id_gasto) ?? [];
      const suyos = f.id_ppto_paquete === null ? [] : (contratistas.get(f.id_ppto_paquete) ?? []);
      lista.push({
        ...f,
        contratistas: [...new Set(suyos.map((c) => c.nombre))],
        monto: r2(Number(f.monto)).toFixed(2),
        porcentaje_deducible: Number(porcentaje),
        descuento: descuentoDeFila(Number(f.monto), Number(porcentaje)).toFixed(2),
      });
      porGasto.set(id_gasto, lista);
    }
    return porGasto;
  }

  private async topeMovilidad(): Promise<number | null> {
    const [p] = await sqlTag(this.sql).rows<{ valor: string }>({ valor: T })`SELECT valor::text AS valor FROM caja_parametro WHERE clave = 'MOVILIDAD_TOPE_DIARIO'`;
    const n = Number(p?.valor);
    return p && p.valor.trim() !== '' && Number.isFinite(n) && n > 0 ? n : null;
  }

  /** Centros de costos para cargar un gasto; busca por nombre. */
  async destinos(texto?: string): Promise<DestinoDto[]> {
    const q = sqlTag(this.sql);
    return q.rows<DestinoDto>({ id: I, nombre: T, id_empresa: IN })`
      SELECT id, centro_costo::text AS nombre, id_empresa FROM "CentroCostos"
       WHERE centro_costo IS NOT NULL AND (${texto?.trim() ?? ''}::text = '' OR centro_costo ILIKE '%' || ${texto?.trim() ?? ''}::text || '%')
       ORDER BY centro_costo LIMIT 40`;
  }

  /** Proveedores registrados (Anexos), por nombre o RUC. */
  async proveedores(texto?: string): Promise<ProveedorDto[]> {
    const q = sqlTag(this.sql);
    const t = texto?.trim() ?? '';
    return q.rows<ProveedorDto>({ id: I, nombre: T, ruc: TN })`
      SELECT a.id, a."Anexo"::text AS nombre, a."NumeroDocIde"::text AS ruc FROM anexos a
       WHERE a."tipoAnexo"::text = 'Proveedor' AND a.estado AND a."Anexo" IS NOT NULL
         AND (a."Anexo" ILIKE '%' || ${t}::text || '%' OR COALESCE(a."NumeroDocIde", '') LIKE ${t}::text || '%')
       ORDER BY a."Anexo" LIMIT 20`;
  }

  async crear(dto: CreateGastoDto, user?: AuthUser): Promise<GastoDto> {
    const quien = user?.usuario ?? 'SISTEMA';
    await this.acceso.exigirEnFondo(user, 'crear', dto.id_fondo);
    const id = await this.db.transaction(async (tx) => {
      const d = await this.preparar(dto, 0, tx);
      const [fila] = await sqlTag(this.sql).rows<{ id: number }>({ id: I }, tx)`
        INSERT INTO caja_gasto (id_fondo, fecha, monto, comprobante, descripcion, id_centro_costo, destino, nota, id_empresa, tipo_comprobante, medio_pago,
                                nro_operacion, id_proveedor, proveedor_ruc, proveedor_nombre, base, igv, es_movilidad, origen, destino_movilidad, motivo_movilidad, registrado_por,
                                id_obra_incidencia)
        VALUES (${dto.id_fondo}::int, ${dto.fecha}::date, ${String(dto.monto)}::numeric, NULLIF(${d.comprobante}::text, ''), ${dto.descripcion.trim()}::text,
                ${d.idCentroCosto}::int, ${d.destino}::text, NULLIF(${d.nota}::text, ''), NULLIF(${d.idEmpresa}::int, 0), ${dto.tipo_comprobante}::text, ${dto.medio_pago}::text,
                NULLIF(${d.operacion}::text, ''), NULLIF(${d.idProveedor}::int, 0), NULLIF(${d.ruc}::text, ''), NULLIF(${d.proveedor}::text, ''),
                NULLIF(${d.base}::text, '')::numeric, NULLIF(${d.igv}::text, '')::numeric, ${d.movilidad}::boolean, NULLIF(${d.origen}::text, ''),
                NULLIF(${d.hacia}::text, ''), NULLIF(${d.motivo}::text, ''), ${quien}::text, NULLIF(${dto.id_obra_incidencia ?? 0}::int, 0))
        RETURNING id`;
      await this.guardarReparto(fila.id, d.reparto, tx);
      return fila.id;
    });
    return this.obtener(id);
  }

  /** Corrige un gasto que todavía no se envió a revisión. No cambia de fondo. */
  async actualizar(id: number, dto: CreateGastoDto, user?: AuthUser): Promise<GastoDto> {
    await this.exigirDelGasto(id, user);
    await this.db.transaction(async (tx) => {
      const g = await this.bloquear(id, tx);
      if (!editable(g)) throw new ConflictException(NO_EDITABLE);
      if (g.id_fondo !== dto.id_fondo) throw new BadRequestException('El gasto no cambia de fondo: bórrelo y regístrelo en el otro');
      const d = await this.preparar(dto, id, tx);
      await sqlTag(this.sql).run(tx)`
        UPDATE caja_gasto
           SET fecha = ${dto.fecha}::date, monto = ${String(dto.monto)}::numeric, comprobante = NULLIF(${d.comprobante}::text, ''), descripcion = ${dto.descripcion.trim()}::text,
               id_centro_costo = ${d.idCentroCosto}::int, destino = ${d.destino}::text, nota = NULLIF(${d.nota}::text, ''), id_empresa = NULLIF(${d.idEmpresa}::int, 0),
               tipo_comprobante = ${dto.tipo_comprobante}::text, medio_pago = ${dto.medio_pago}::text, nro_operacion = NULLIF(${d.operacion}::text, ''),
               id_proveedor = NULLIF(${d.idProveedor}::int, 0), proveedor_ruc = NULLIF(${d.ruc}::text, ''), proveedor_nombre = NULLIF(${d.proveedor}::text, ''),
               base = NULLIF(${d.base}::text, '')::numeric, igv = NULLIF(${d.igv}::text, '')::numeric, es_movilidad = ${d.movilidad}::boolean,
               origen = NULLIF(${d.origen}::text, ''), destino_movilidad = NULLIF(${d.hacia}::text, ''), motivo_movilidad = NULLIF(${d.motivo}::text, ''),
               id_obra_incidencia = NULLIF(${dto.id_obra_incidencia ?? 0}::int, 0)
         WHERE id = ${id}::int`;
      await this.guardarReparto(id, d.reparto, tx);
    });
    return this.obtener(id);
  }

  private async guardarReparto(idGasto: number, filas: readonly FilaReparto[], tx: Tx): Promise<void> {
    const q = sqlTag(this.sql);
    await q.run(tx)`DELETE FROM caja_gasto_reparto WHERE id_gasto = ${idGasto}::int`;
    for (const [orden, f] of filas.entries()) {
      await q.run(tx)`
        INSERT INTO caja_gasto_reparto (id_gasto, orden, id_centro_costo, id_ppto_paquete, monto, porcentaje_deducible, id_contrato)
        VALUES (${idGasto}::int, ${orden}::int, ${f.id_centro_costo}::int, NULLIF(${f.id_ppto_paquete ?? 0}::int, 0), ${String(f.monto)}::numeric,
                ${String(f.porcentaje_deducible ?? 0)}::numeric, NULLIF(${f.id_contrato ?? 0}::int, 0))`;
    }
  }

  /**
   * Las partes del gasto, ya validadas (plan 23). Quien no envía `reparto` carga todo a su centro de costos; si solo corrige otros datos
   * de un gasto que ya estaba repartido, se conserva como estaba. Un paquete que el gasto ya tenía se respeta aunque su presupuesto se esté
   * versionando.
   */
  private async resolverReparto(dto: CreateGastoDto, idGasto: number, idCcFondo: number | null, tx: Tx): Promise<FilaReparto[]> {
    const q = sqlTag(this.sql);
    const previas = (
      await q.rows<{ id_centro_costo: number; id_ppto_paquete: number | null; monto: string; porcentaje: string; id_contrato: number | null }>(
        { id_centro_costo: I, id_ppto_paquete: IN, monto: T, porcentaje: T, id_contrato: IN },
        tx,
      )`
        SELECT id_centro_costo, id_ppto_paquete, monto::text AS monto, porcentaje_deducible::text AS porcentaje, id_contrato
          FROM caja_gasto_reparto WHERE id_gasto = ${idGasto}::int ORDER BY orden, id`
    ).map(({ porcentaje, ...p }) => ({ ...p, monto: Number(p.monto), porcentaje_deducible: Number(porcentaje) }));
    if (!dto.reparto) {
      const sirve = previas[0]?.id_centro_costo === dto.id_centro_costo && r2(previas.reduce((a, p) => a + p.monto, 0)) === r2(dto.monto);
      return sirve ? previas : [{ id_centro_costo: dto.id_centro_costo, id_ppto_paquete: null, monto: dto.monto }];
    }

    const filas: FilaReparto[] = dto.reparto.map((f) => ({
      id_centro_costo: f.id_centro_costo,
      id_ppto_paquete: f.id_ppto_paquete,
      monto: f.monto,
      porcentaje_deducible: f.porcentaje_deducible ?? 0,
      id_contrato: f.id_contrato ?? null,
    }));
    const ccs = [...new Set(filas.map((f) => f.id_centro_costo))].join(',');
    const existentes = await q.rows<{ id: number; con_paquetes: boolean }>({ id: I, con_paquetes: B }, tx)`
      SELECT c.id, EXISTS (SELECT 1 FROM ppto_paquete pq JOIN "ppto_Principal" p ON p.id = pq.id_presupuesto
                            WHERE p.id_centro_costo = c.id AND p.estado_ppto::text IN ('APROBADO', 'ENTREGADO', 'LIQUIDADO')) AS con_paquetes
        FROM "CentroCostos" c WHERE c.id = ANY(string_to_array(${ccs}::text, ',')::int[])`;
    const falta = filas.find((f) => !existentes.some((c) => c.id === f.id_centro_costo));
    if (falta) throw new BadRequestException(`El centro de costos ${falta.id_centro_costo} no existe`);
    const problema = errorReparto(filas, dto.monto, {
      conPaquetes: new Set(existentes.filter((c) => c.con_paquetes).map((c) => c.id)),
      id_centro_costo_fondo: idCcFondo,
    });
    if (problema) throw new BadRequestException(problema);
    for (const f of filas) {
      if (!f.id_ppto_paquete) continue;
      const yaEra = previas.some((p) => p.id_centro_costo === f.id_centro_costo && p.id_ppto_paquete === f.id_ppto_paquete);
      if (!yaEra) await exigirPaqueteDelCc(this.sql, f.id_ppto_paquete, f.id_centro_costo, tx);
    }
    const deducibles = filas.filter((f) => (f.porcentaje_deducible ?? 0) > 0).flatMap((f) => (f.id_ppto_paquete ? [f.id_ppto_paquete] : []));
    const contratistas = await contratistasDePaquetes(this.sql, [...new Set(deducibles)], tx);
    for (const f of filas) {
      const c = contratoDeFila(f, contratistas.get(f.id_ppto_paquete ?? 0) ?? []);
      if ('codigo' in c) throw c.codigo === 'CONTRATISTA_REQUERIDO' ? new BadRequestException(c) : new ConflictException(c);
      f.id_contrato = c.id_contrato;
    }
    return filas;
  }

  /**
   * Valida el gasto y resuelve lo que no escribe la persona: el nombre del centro de costos, la empresa, los datos del proveedor
   * registrado y la base e IGV de una factura. `idGasto` es el que se corrige (0 = nuevo). Bloquea el fondo.
   */
  private async preparar(dto: CreateGastoDto, idGasto: number, tx: Tx) {
    const q = sqlTag(this.sql);
    const [f] = await q.rows<{ estado: EstadoFondo; tipo: TipoFondo; entregado: string; gastado: string; id_empresa: number | null; id_cc: number | null; tope: string | null; nuevo: boolean; depositado: boolean }>(
      { estado: T, tipo: T, entregado: T, gastado: T, id_empresa: IN, id_cc: IN, tope: TN, nuevo: B, depositado: B },
      tx,
    )`
      SELECT f.estado::text AS estado, f.tipo::text AS tipo, f.monto_entregado::text AS entregado, f.id_empresa, f.id_centro_costo AS id_cc, f.tope_gasto::text AS tope,
             (f.modelo::text = 'NUEVO') AS nuevo, EXISTS (SELECT 1 FROM caja_fondo_devolucion dv WHERE dv.id_fondo = f.id) AS depositado,
             COALESCE((SELECT SUM(g.monto) FROM caja_gasto g WHERE g.id_fondo = f.id AND NOT g.repuesto AND g.id <> ${idGasto}::int), 0)::text AS gastado
        FROM caja_fondo f WHERE f.id = ${dto.id_fondo}::int FOR UPDATE OF f`;
    if (!f) throw new NotFoundException(`El fondo ${dto.id_fondo} no existe`);

    const reparto = await this.resolverReparto(dto, idGasto, f.tipo === 'FONDO_FIJO' ? f.id_cc : null, tx);
    const idCentroCosto = reparto[0].id_centro_costo;
    const [cc] = await q.rows<{ nombre: string; id_empresa: number | null }>({ nombre: T, id_empresa: IN }, tx)`
      SELECT centro_costo::text AS nombre, id_empresa FROM "CentroCostos" WHERE id = ${idCentroCosto}::int`;
    if (!cc) throw new BadRequestException(`El centro de costos ${idCentroCosto} no existe`);

    if (dto.id_obra_incidencia !== undefined) {
      if (f.tipo !== 'FONDO_FIJO') throw new BadRequestException('Solo un gasto del fondo fijo se enlaza a una incidencia de la obra');
      const [i] = await q.rows<{ id: number }>({ id: I }, tx)`
        SELECT id FROM obra_incidencias_rfi WHERE id = ${dto.id_obra_incidencia}::int AND id_centro_costo = ${idCentroCosto}::int`;
      if (!i) throw new BadRequestException('La incidencia no es de esa obra');
    }

    if (dto.id_empresa !== undefined) {
      const [e] = await q.rows<{ id: number }>({ id: I }, tx)`SELECT id_empresa AS id FROM empresas WHERE id_empresa = ${dto.id_empresa}::int`;
      if (!e) throw new BadRequestException(`La empresa ${dto.id_empresa} no existe`);
    }

    let ruc = dto.proveedor_ruc?.trim() ?? '';
    let proveedor = dto.proveedor_nombre?.trim() ?? '';
    if (dto.id_proveedor !== undefined) {
      const [a] = await q.rows<{ nombre: string | null; ruc: string | null }>({ nombre: TN, ruc: TN }, tx)`
        SELECT "Anexo"::text AS nombre, "NumeroDocIde"::text AS ruc FROM anexos WHERE id = ${dto.id_proveedor}::int`;
      if (!a) throw new BadRequestException(`El proveedor ${dto.id_proveedor} no existe`);
      ruc ||= a.ruc?.trim() ?? '';
      proveedor ||= a.nombre?.trim() ?? '';
    }

    const comprobante = dto.tipo_comprobante === 'SIN_COMPROBANTE' ? '' : normalizarComprobante(dto.comprobante);
    // Un comprobante o una operación se registra una sola vez en TODO el sistema, aunque el primero esté en un fondo ya cerrado.
    // Un mismo número de factura puede repetirse entre proveedores distintos: con RUC en ambos lados se exige el mismo RUC.
    const donde = (f: { responsable: string; fecha: string; id_fondo: number }): string =>
      `la caja chica de ${f.responsable} (fondo N.º ${f.id_fondo}, gasto del ${f.fecha.slice(8, 10)}/${f.fecha.slice(5, 7)}/${f.fecha.slice(0, 4)})`;
    const [yaComprobante] = comprobante
      ? await q.rows<{ id_fondo: number; fecha: string; responsable: string }>({ id_fondo: I, fecha: T, responsable: T }, tx)`
          SELECT g.id_fondo, g.fecha::text AS fecha, COALESCE(a."Anexo", 'Trabajador ' || f.id_trabajador::text)::text AS responsable
            FROM caja_gasto g JOIN caja_fondo f ON f.id = g.id_fondo LEFT JOIN anexos a ON a.id = f.id_trabajador
           WHERE UPPER(g.comprobante) = ${comprobante}::text AND g.id <> ${idGasto}::int
             AND (${ruc}::text = '' OR COALESCE(g.proveedor_ruc::text, '') = '' OR g.proveedor_ruc::text = ${ruc}::text)
           ORDER BY g.id LIMIT 1`
      : [];
    const operacion = normalizarOperacion(dto.nro_operacion);
    const [yaOperacion] = operacion
      ? await q.rows<{ id_fondo: number; fecha: string; responsable: string }>({ id_fondo: I, fecha: T, responsable: T }, tx)`
          SELECT g.id_fondo, g.fecha::text AS fecha, COALESCE(a."Anexo", 'Trabajador ' || f.id_trabajador::text)::text AS responsable
            FROM caja_gasto g JOIN caja_fondo f ON f.id = g.id_fondo LEFT JOIN anexos a ON a.id = f.id_trabajador
           WHERE UPPER(REPLACE(g.nro_operacion::text, ' ', '')) = ${operacion}::text AND g.id <> ${idGasto}::int
           ORDER BY g.id LIMIT 1`
      : [];

    const movilidad = dto.es_movilidad === true;
    const origen = movilidad ? (dto.origen?.trim() ?? '') : '';
    const hacia = movilidad ? (dto.destino_movilidad?.trim() ?? '') : '';
    const motivo = movilidad ? (dto.motivo_movilidad?.trim() ?? '') : '';

    if (dto.medio_pago !== 'EFECTIVO' && dto.tipo_comprobante !== 'FACTURA' && !dto.nro_operacion?.trim()) {
      throw new BadRequestException('Escriba el número de operación: el medio de pago no es efectivo');
    }

    const problema = errorGasto(
      {
        fecha: dto.fecha, monto: dto.monto, descripcion: dto.descripcion, id_centro_costo: idCentroCosto, tipo_comprobante: dto.tipo_comprobante,
        comprobante, nota: dto.nota, proveedor_ruc: ruc, proveedor_nombre: proveedor, base: dto.base, igv: dto.igv, es_movilidad: movilidad,
        origen, destino_movilidad: hacia, motivo_movilidad: motivo,
      },
      {
        hoy: hoyLima(),
        // El reembolso no tiene fondo ni tope.
        saldo: f.tipo === 'REEMBOLSO' ? Number.POSITIVE_INFINITY : saldoDelFondo(Number(f.entregado), Number(f.gastado)),
        // Modelo nuevo: con el sobrante ya depositado el gasto ya no cambia, así que no admite más.
        fondoAbierto: f.estado === 'ABIERTO' && !(f.nuevo && f.depositado),
        permiteExceso: f.nuevo,
        comprobanteRepetido: yaComprobante !== undefined,
        repetidoEn: yaComprobante ? donde(yaComprobante) : null,
        operacionRepetida: yaOperacion !== undefined,
        operacion,
        operacionRepetidaEn: yaOperacion ? donde(yaOperacion) : null,
        tope: f.tipo === 'FONDO_FIJO' && f.tope !== null ? Number(f.tope) : null,
        id_centro_costo_fondo: f.tipo === 'FONDO_FIJO' ? f.id_cc : null,
      },
    );
    if (problema) throw new ConflictException(problema);

    // Base e IGV solo en facturas: lo que se escribió o, si no, el 18 %.
    const desglose =
      dto.tipo_comprobante !== 'FACTURA' ? null : dto.base !== undefined || dto.igv !== undefined ? { base: dto.base ?? 0, igv: dto.igv ?? 0 } : desglosarIgv(dto.monto);
    return {
      comprobante,
      idCentroCosto,
      reparto,
      destino: cc.nombre,
      nota: dto.nota?.trim() ?? '',
      idEmpresa: dto.id_empresa ?? cc.id_empresa ?? f.id_empresa ?? 0,
      operacion: dto.nro_operacion?.trim() ?? '',
      idProveedor: dto.id_proveedor ?? 0,
      ruc,
      proveedor,
      base: desglose ? String(desglose.base) : '',
      igv: desglose ? String(desglose.igv) : '',
      movilidad,
      origen,
      hacia,
      motivo,
    };
  }

  /** Administración autoriza rendir un gasto sin evidencia, dejando escrito el motivo (RN-42). */
  async autorizarSinEvidencia(id: number, nota: string, user?: AuthUser): Promise<GastoDto> {
    const texto = `${nota.trim()} (${user?.usuario ?? 'SISTEMA'})`.slice(0, 300);
    await this.db.transaction(async (tx) => {
      const g = await this.bloquear(id, tx);
      if (g.repuesto || g.estado_rendicion === 'APROBADA' || g.estado_rendicion === 'PAGADA') throw new ConflictException('El gasto ya se aprobó');
      await sqlTag(this.sql).run(tx)`UPDATE caja_gasto SET sin_evidencia_nota = ${texto}::text WHERE id = ${id}::int`;
    });
    return this.obtener(id);
  }

  /** Guarda una evidencia ya escrita en disco por multer; si el gasto no admite cambios, borra el archivo. */
  async adjuntar(id: number, file: ArchivoEvidencia | undefined, user?: AuthUser): Promise<GastoDto> {
    if (!file) throw new BadRequestException('Adjunte la foto o el PDF en el campo «archivo»');
    const clave = `${carpetaGasto(id)}/${file.filename}`;
    try {
      await this.exigirDelGasto(id, user);
      await this.db.transaction(async (tx) => {
        const g = await this.bloquear(id, tx);
        if (!editable(g)) throw new ConflictException(NO_EDITABLE);
        await sqlTag(this.sql).run(tx)`
          INSERT INTO caja_gasto_archivo (id_gasto, archivo_url, nombre, bytes, registrado_por)
          VALUES (${id}::int, ${clave}::text, ${normalizarNombre(file.originalname).slice(-200)}::text, ${file.size}::int, ${user?.usuario ?? 'SISTEMA'}::text)`;
      });
    } catch (e) {
      await borrarDeCarpeta(carpetaGasto(id), clave);
      throw e;
    }
    return this.obtener(id);
  }

  /** Ruta en disco y nombre de una evidencia, para verla o descargarla. */
  async archivo(id: number, idArchivo: number): Promise<{ ruta: string; nombre: string }> {
    const a = await this.filaArchivo(id, idArchivo);
    return { ruta: rutaEnCarpeta(carpetaGasto(id), a.url), nombre: a.nombre };
  }

  async quitarArchivo(id: number, idArchivo: number, user?: AuthUser): Promise<GastoDto> {
    await this.exigirDelGasto(id, user);
    const a = await this.filaArchivo(id, idArchivo);
    await this.db.transaction(async (tx) => {
      const g = await this.bloquear(id, tx);
      if (!editable(g)) throw new ConflictException(NO_EDITABLE);
      await sqlTag(this.sql).run(tx)`DELETE FROM caja_gasto_archivo WHERE id = ${idArchivo}::int AND id_gasto = ${id}::int`;
    });
    await borrarDeCarpeta(carpetaGasto(id), a.url);
    return this.obtener(id);
  }

  private async filaArchivo(id: number, idArchivo: number): Promise<{ url: string; nombre: string }> {
    const [a] = await sqlTag(this.sql).rows<{ url: string; nombre: string }>({ url: T, nombre: T })`
      SELECT archivo_url::text AS url, nombre::text AS nombre FROM caja_gasto_archivo WHERE id = ${idArchivo}::int AND id_gasto = ${id}::int`;
    if (!a) throw new NotFoundException('El archivo no existe en ese gasto');
    return a;
  }

  /** Quien toca un gasto existente debe poder registrar en su fondo. */
  private async exigirDelGasto(id: number, user?: AuthUser): Promise<void> {
    const [g] = await sqlTag(this.sql).rows<{ id_fondo: number }>({ id_fondo: I })`SELECT id_fondo FROM caja_gasto WHERE id = ${id}::int`;
    if (!g) throw new NotFoundException(`El gasto ${id} no existe`);
    await this.acceso.exigirEnFondo(user, 'crear', g.id_fondo);
  }

  /** Bloquea el gasto y trae lo necesario para saber si admite cambios. */
  private async bloquear(id: number, tx: Tx): Promise<{ id_fondo: number; id_rendicion: number | null; repuesto: boolean; estado_rendicion: string | null }> {
    const [g] = await sqlTag(this.sql).rows<{ id_fondo: number; id_rendicion: number | null; repuesto: boolean; estado_rendicion: string | null }>(
      { id_fondo: I, id_rendicion: IN, repuesto: B, estado_rendicion: TN },
      tx,
    )`
      SELECT g.id_fondo, g.id_rendicion, g.repuesto, (SELECT r.estado::text FROM caja_rendicion r WHERE r.id = g.id_rendicion) AS estado_rendicion
        FROM caja_gasto g WHERE g.id = ${id}::int FOR UPDATE OF g`;
    if (!g) throw new NotFoundException(`El gasto ${id} no existe`);
    return g;
  }

  /** Solo se borra un gasto que todavía no entró en una rendición; se van también sus evidencias. */
  async eliminar(id: number): Promise<{ deleted: boolean; id: number }> {
    await this.db.transaction(async (tx) => {
      const g = await this.bloquear(id, tx);
      if (g.id_rendicion !== null) throw new ConflictException('El gasto ya está en una rendición: quítelo anulando o eliminando la rendición');
      await sqlTag(this.sql).run(tx)`DELETE FROM caja_gasto WHERE id = ${id}::int`;
    });
    await borrarCarpeta(carpetaGasto(id));
    return { deleted: true, id };
  }

  private async obtener(id: number): Promise<GastoDto> {
    const [g] = await this.leer(0, id);
    if (!g) throw new NotFoundException(`El gasto ${id} no existe`);
    return g;
  }
}
