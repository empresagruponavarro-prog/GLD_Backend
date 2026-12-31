import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { AuthUser } from '../../../platform/auth/jwt/auth-user.js';
import { DB, type Database } from '../../../prisma/prisma.module.js';
import { AlmacenSql, B, I, IN, T, TN, sqlTag, type Tx } from '../../almacen/shared/almacen-sql.js';
import {
  anularDeductivosDeRendicion,
  crearDeductivosDeRendicion,
  descuentosPorContratista,
  type DescuentoContratistaDto,
} from '../../valorizaciones/shared/deductivo-de-origen.js';
import { InventarioLedger } from '../../almacen/shared/inventario-ledger.js';
import { insertarDocumentoOrigen } from '../../documentos/shared/documento-origen-insert.js';
import { estadoPago, saldosPago, type EstadoPago } from '../../tesoreria/shared/do-saldos-pago.js';
import {
  agruparPorEmpresa,
  errorAprobacion,
  errorRendicion,
  errorRevision,
  errorSolicitante,
  estadoPagoRendicion,
  excesoDeCaja,
  hoyLima,
  r2,
  siguienteNumeroExceso,
  siguienteNumeroRendicion,
  TITULO_RENDICION,
  transicion,
  type AccionRendicion,
  type EstadoRendicion,
  type TipoFondo,
} from '../caja-chica.reglas.js';
import { GastosHandler, type GastoDto } from '../gastos/gastos.handler.js';
import { AccesoCajaService } from '../shared/acceso-caja.service.js';
import { SincronizarPagosService } from '../shared/sincronizar-pagos.service.js';
import type { ArmarRendicionDto } from './rendiciones.dto.js';

interface FilaRendicion {
  id: number;
  numero: string;
  id_fondo: number;
  tipo_fondo: TipoFondo;
  id_trabajador: number;
  responsable: string;
  area: string | null;
  empresa: string;
  monto_fondo: string;
  desde: string;
  hasta: string;
  estado: EstadoRendicion;
  comentario: string | null;
  motivo: string | null;
  id_solicitado_por: number | null;
  solicitado_por: string | null;
  total: string;
  cantidad: number;
  a_descontar: string;
  elaborado_por: string | null;
  revisado_por: string | null;
  revisado_en: string | null;
  aprobado_por: string | null;
  aprobado_en: string | null;
  pagado_por: string | null;
  pagado_en: string | null;
  creado: string;
}

interface FilaDocumento {
  id_rendicion: number;
  id_documento: number;
  numero_documento: string;
  id_empresa: number | null;
  empresa: string | null;
  monto: string;
  total: string;
  estado: string;
}

/** Un documento CCH de la rendición (uno por empresa), que Tesorería programa y paga. */
export interface DocumentoRendicionDto {
  id_documento: number;
  numero_documento: string;
  id_empresa: number | null;
  empresa: string | null;
  monto: string;
  estado_pago: EstadoPago | null;
}

export interface RendicionDto {
  id: number;
  numero: string;
  id_fondo: number;
  tipo_fondo: TipoFondo;
  responsable: string;
  area: string | null;
  empresa: string;
  /** Monto del fondo («su caja chica es de…»): sirve para mostrar cuánto se pasó del fondo. */
  monto_fondo: string;
  desde: string;
  hasta: string;
  estado: EstadoRendicion;
  comentario: string | null;
  motivo: string | null;
  id_solicitado_por: number | null;
  solicitado_por: string | null;
  total: string;
  cantidad_gastos: number;
  /** Lo que se descuenta a contratistas (plan 23): previsto antes de aprobar, vigente después. */
  a_descontar: string;
  elaborado_por: string | null;
  revisado_por: string | null;
  fecha_revision: string | null;
  aprobado_por: string | null;
  fecha_aprobacion: string | null;
  pagado_por: string | null;
  fecha_pago: string | null;
  fecha_creacion: string;
  documentos: DocumentoRendicionDto[];
  /** Los números de sus documentos, juntos (`null` antes de aprobar). */
  numero_documento: string | null;
  /** Estado del pago de todos sus documentos; `null` antes de aprobar. */
  estado_pago: EstadoPago | null;
}

export interface FirmaDto {
  nombre: string | null;
  cargo: string | null;
  fecha: string | null;
}

export interface RendicionDetalleDto extends RendicionDto {
  gastos: GastoDto[];
  /** Lo que se descuenta a cada contratista (plan 23): previsto antes de aprobar, registrado después. */
  descuentos_por_contratista: DescuentoContratistaDto[];
  /** Cabecera del formato impreso (RN-39); el código y la versión están vacíos mientras no se indiquen. */
  formato: { titulo: string; codigo: string; version: string };
  firmas: { elaborado: FirmaDto; revisado: FirmaDto; aprobado: FirmaDto; solicitado: FirmaDto; rinde: FirmaDto };
}

const SPEC = {
  id: I, numero: T, id_fondo: I, tipo_fondo: T, id_trabajador: I, responsable: T, area: TN, empresa: T, monto_fondo: T, desde: T, hasta: T, estado: T, comentario: TN,
  motivo: TN, id_solicitado_por: IN, solicitado_por: TN, total: T, cantidad: I, a_descontar: T, elaborado_por: TN, revisado_por: TN, revisado_en: TN, aprobado_por: TN, aprobado_en: TN,
  pagado_por: TN, pagado_en: TN, creado: T,
} as const;

const dia = (t: string | null): string | null => (t ? t.slice(0, 10) : null);

/** Rendiciones: reúnen los gastos de un rango, pasan por revisión y aprobación; al aprobarse nacen los documentos CCH que paga Tesorería. */
@Injectable()
export class RendicionesHandler {
  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly sql: AlmacenSql,
    private readonly ledger: InventarioLedger,
    private readonly gastos: GastosHandler,
    private readonly pagos: SincronizarPagosService,
    private readonly acceso: AccesoCajaService,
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

    const parametros = await q.rows<{ clave: string; valor: string }>({ clave: T, valor: T })`
      SELECT clave::text AS clave, valor::text AS valor FROM caja_parametro WHERE clave IN ('FORMATO_CODIGO', 'FORMATO_VERSION')`;
    const parametro = (clave: string) => parametros.find((p) => p.clave === clave)?.valor ?? '';

    return {
      ...rend,
      gastos,
      descuentos_por_contratista: await descuentosPorContratista(this.sql, id),
      formato: { titulo: TITULO_RENDICION[fila.tipo_fondo], codigo: parametro('FORMATO_CODIGO'), version: parametro('FORMATO_VERSION') },
      firmas: {
        elaborado: { ...(await this.firmaDeUsuario(fila.elaborado_por)), fecha: dia(fila.creado) },
        revisado: { ...(await this.firmaDeUsuario(fila.revisado_por)), fecha: dia(fila.revisado_en) },
        aprobado: { ...(await this.firmaDeUsuario(fila.aprobado_por)), fecha: dia(fila.aprobado_en) },
        solicitado: { ...(await this.firmaDeTrabajador(fila.id_solicitado_por)), fecha: null },
        rinde: { ...(await this.firmaDeTrabajador(fila.id_trabajador)), fecha: null },
      },
    };
  }

  /** Nombre y cargo (especialidad/cargo, tipo de trabajador o área) de quien firma desde el sistema. */
  private async firmaDeUsuario(usuario: string | null): Promise<{ nombre: string | null; cargo: string | null }> {
    if (!usuario) return { nombre: null, cargo: null };
    const [p] = await sqlTag(this.sql).rows<{ nombre: string | null; cargo: string | null }>({ nombre: TN, cargo: TN })`
      SELECT COALESCE(a."Anexo", u."Nombres")::text AS nombre, COALESCE(ae."Anexo Especialidad", tt.nombre, ar.nombre, au.nombre)::text AS cargo
        FROM usuarios u
             LEFT JOIN anexos a ON a.id = u.id_trabajador
             LEFT JOIN "anexo_Especialidad" ae ON ae.id = a."AnexoEspecialidadId"
             LEFT JOIN trabajador t ON t.id_anexo = u.id_trabajador
             LEFT JOIN rrhh_tipo_trabajador tt ON tt.id = t.id_tipo_trabajador
             LEFT JOIN area ar ON ar.id = t.id_area
             LEFT JOIN area au ON au.id = u.id_area
       WHERE u."Usuario" = ${usuario}::text LIMIT 1`;
    return { nombre: p?.nombre ?? usuario, cargo: p?.cargo ?? null };
  }

  private async firmaDeTrabajador(idAnexo: number | null): Promise<{ nombre: string | null; cargo: string | null }> {
    if (!idAnexo) return { nombre: null, cargo: null };
    const [p] = await sqlTag(this.sql).rows<{ nombre: string | null; cargo: string | null }>({ nombre: TN, cargo: TN })`
      SELECT a."Anexo"::text AS nombre, COALESCE(ae."Anexo Especialidad", tt.nombre, ar.nombre)::text AS cargo
        FROM anexos a
             LEFT JOIN "anexo_Especialidad" ae ON ae.id = a."AnexoEspecialidadId"
             LEFT JOIN trabajador t ON t.id_anexo = a.id
             LEFT JOIN rrhh_tipo_trabajador tt ON tt.id = t.id_tipo_trabajador
             LEFT JOIN area ar ON ar.id = t.id_area
       WHERE a.id = ${idAnexo}::int`;
    return { nombre: p?.nombre ?? null, cargo: p?.cargo ?? null };
  }

  private async mapear(filas: FilaRendicion[]): Promise<RendicionDto[]> {
    if (filas.length === 0) return [];
    const csv = filas.map((f) => f.id).join(',');
    const documentos = await sqlTag(this.sql).rows<FilaDocumento>({
      id_rendicion: I, id_documento: I, numero_documento: T, id_empresa: IN, empresa: TN, monto: T, total: T, estado: T,
    })`
      SELECT rd.id_rendicion, rd.id_documento_origen AS id_documento, rd.numero_documento::text AS numero_documento, rd.id_empresa,
             e.razon_social::text AS empresa, rd.monto::text AS monto, d.total::text AS total, d.estado::text AS estado
        FROM caja_rendicion_documento rd
             JOIN "documentosOrigen" d ON d.id = rd.id_documento_origen
             LEFT JOIN empresas e ON e.id_empresa = rd.id_empresa
       WHERE rd.id_rendicion = ANY(string_to_array(${csv}::text, ',')::int[])
       ORDER BY rd.id`;
    const saldos = await saldosPago(this.sql, documentos.map((d) => d.id_documento));

    return filas.map((f) => {
      const vigente = f.estado === 'APROBADA' || f.estado === 'PAGADA';
      const suyos: DocumentoRendicionDto[] = documentos
        .filter((d) => d.id_rendicion === f.id)
        .map((d) => {
          const s = saldos.get(d.id_documento);
          return {
            id_documento: d.id_documento,
            numero_documento: d.numero_documento,
            id_empresa: d.id_empresa,
            empresa: d.empresa,
            monto: r2(Number(d.monto)).toFixed(2),
            estado_pago: vigente && s ? estadoPago(d.estado === 'ANULADO', Number(d.total), 0, s) : null,
          };
        });
      return {
        id: f.id,
        numero: f.numero,
        id_fondo: f.id_fondo,
        tipo_fondo: f.tipo_fondo,
        responsable: f.responsable,
        area: f.area,
        empresa: f.empresa,
        monto_fondo: r2(Number(f.monto_fondo)).toFixed(2),
        desde: f.desde,
        hasta: f.hasta,
        estado: f.estado,
        comentario: f.comentario,
        motivo: f.motivo,
        id_solicitado_por: f.id_solicitado_por,
        solicitado_por: f.solicitado_por,
        total: r2(Number(f.total)).toFixed(2),
        cantidad_gastos: f.cantidad,
        a_descontar: r2(Number(f.a_descontar)).toFixed(2),
        elaborado_por: f.elaborado_por,
        revisado_por: f.revisado_por,
        fecha_revision: dia(f.revisado_en),
        aprobado_por: f.aprobado_por,
        fecha_aprobacion: dia(f.aprobado_en),
        pagado_por: f.pagado_por,
        fecha_pago: dia(f.pagado_en),
        fecha_creacion: dia(f.creado) ?? f.creado,
        documentos: suyos,
        numero_documento: suyos.map((d) => d.numero_documento).join(', ') || null,
        estado_pago: estadoPagoRendicion(suyos.flatMap((d) => (d.estado_pago ? [d.estado_pago] : []))),
      };
    });
  }

  async crear(dto: ArmarRendicionDto, user?: AuthUser): Promise<RendicionDto> {
    const quien = user?.usuario ?? 'SISTEMA';
    if (dto.desde > dto.hasta) throw new BadRequestException('La fecha «desde» no puede ser posterior a «hasta»');
    await this.acceso.exigirEnFondo(user, 'crear', dto.id_fondo);
    const id = await this.db.transaction(async (tx) => {
      const q = sqlTag(this.sql);
      const [f] = await q.rows<{ estado: string; id_trabajador: number }>({ estado: T, id_trabajador: I }, tx)`
        SELECT estado::text AS estado, id_trabajador FROM caja_fondo WHERE id = ${dto.id_fondo}::int FOR UPDATE`;
      if (!f) throw new NotFoundException(`El fondo ${dto.id_fondo} no existe`);
      if (f.estado !== 'ABIERTO') throw new ConflictException('El fondo está cerrado');
      const [jefe] = await q.rows<{ id: number }>({ id: I }, tx)`
        SELECT id FROM anexos WHERE id = ${dto.id_solicitado_por}::int AND "tipoAnexo"::text = 'Trabajador' AND estado`;
      if (!jefe) throw new BadRequestException('«Solicitado por» debe ser un trabajador activo');
      const problema = errorSolicitante(dto.id_solicitado_por, f.id_trabajador);
      if (problema) throw new ConflictException(problema);
      const lista = await q.rows<{ id: number }>({ id: I }, tx)`
        SELECT id FROM caja_gasto
         WHERE id_fondo = ${dto.id_fondo}::int AND id_rendicion IS NULL AND NOT repuesto AND fecha BETWEEN ${dto.desde}::date AND ${dto.hasta}::date
         FOR UPDATE`;
      if (lista.length === 0) throw new ConflictException('No hay gastos sin rendir en ese rango de fechas');
      const existentes = await q.rows<{ numero: string }>({ numero: T }, tx)`SELECT numero::text AS numero FROM caja_rendicion`;
      const numero = siguienteNumeroRendicion(existentes.map((e) => e.numero));
      const [r] = await q.rows<{ id: number }>({ id: I }, tx)`
        INSERT INTO caja_rendicion (numero, id_fondo, desde, hasta, motivo, id_solicitado_por, elaborado_por)
        VALUES (${numero}::text, ${dto.id_fondo}::int, ${dto.desde}::date, ${dto.hasta}::date, ${dto.motivo.trim()}::text, ${dto.id_solicitado_por}::int, ${quien}::text)
        RETURNING id`;
      await q.run(tx)`
        UPDATE caja_gasto SET id_rendicion = ${r.id}::int
         WHERE id_fondo = ${dto.id_fondo}::int AND id_rendicion IS NULL AND NOT repuesto AND fecha BETWEEN ${dto.desde}::date AND ${dto.hasta}::date`;
      return r.id;
    });
    const [r] = await this.mapear([await this.fila(id)]);
    return r;
  }

  /** Administración recibe y verifica las boletas (RN-36); no cambia el estado de la rendición. */
  async revisar(id: number, user?: AuthUser): Promise<RendicionDto> {
    const quien = user?.usuario ?? 'SISTEMA';
    await this.db.transaction(async (tx) => {
      const r = await this.bloquear(id, tx);
      const problema = errorRevision(r.estado, r.revisado);
      if (problema) throw new ConflictException(problema);
      await this.exigirCompletos(id, tx);
      await sqlTag(this.sql).run(tx)`UPDATE caja_rendicion SET revisado_por = ${quien}::text, revisado_en = now() WHERE id = ${id}::int`;
    });
    const [r] = await this.mapear([await this.fila(id)]);
    return r;
  }

  /** Enviar, observar, aprobar o anular: valida el estado actual y aplica lo que corresponde. Pagar lo hace Tesorería con los documentos CCH. */
  async cambiar(id: number, accion: Exclude<AccionRendicion, 'pagar'>, user?: AuthUser, comentario?: string): Promise<RendicionDto> {
    const quien = user?.usuario ?? 'SISTEMA';
    await this.pagos.sincronizar();
    if (accion !== 'anular') {
      const [r] = await sqlTag(this.sql).rows<{ id_fondo: number }>({ id_fondo: I })`SELECT id_fondo FROM caja_rendicion WHERE id = ${id}::int`;
      if (!r) throw new NotFoundException(`La rendición ${id} no existe`);
      await this.acceso.exigirEnFondo(user, accion === 'enviar' ? 'crear' : 'aprobar', r.id_fondo);
    }
    await this.db.transaction(async (tx) => {
      const q = sqlTag(this.sql);
      const r = await this.bloquear(id, tx);
      const t = transicion(r.estado, accion);
      if ('error' in t) throw new ConflictException(t.error);
      switch (accion) {
        case 'enviar':
          await this.exigirCompletos(id, tx);
          await q.run(tx)`UPDATE caja_rendicion SET estado = 'EN_REVISION', comentario = NULL, revisado_por = NULL, revisado_en = NULL WHERE id = ${id}::int`;
          break;
        case 'observar':
          await q.run(tx)`
            UPDATE caja_rendicion SET estado = 'OBSERVADA', comentario = ${(comentario ?? '').trim()}::text, revisado_por = NULL, revisado_en = NULL
             WHERE id = ${id}::int`;
          break;
        case 'aprobar': {
          const falta = errorAprobacion(r.tipo, r.revisado);
          if (falta) throw new ConflictException(falta);
          await this.exigirCompletos(id, tx);
          await this.aprobar(id, r, quien, tx);
          await crearDeductivosDeRendicion(this.sql, tx, id, quien);
          break;
        }
        case 'anular':
          await this.anularDocumentos(id, r.numero, tx);
          await anularDeductivosDeRendicion(this.sql, tx, id, r.numero);
          await this.liberarGastos(id, tx);
          await q.run(tx)`UPDATE caja_rendicion SET estado = 'ANULADA', comentario = ${(comentario ?? '').trim()}::text WHERE id = ${id}::int`;
          break;
      }
    });
    const [r] = await this.mapear([await this.fila(id)]);
    return r;
  }

  private async bloquear(id: number, tx: Tx): Promise<{ estado: EstadoRendicion; numero: string; motivo: string | null; revisado: boolean; id_fondo: number; tipo: TipoFondo }> {
    const [r] = await sqlTag(this.sql).rows<{ estado: EstadoRendicion; numero: string; motivo: string | null; revisado_en: string | null; id_fondo: number; tipo: TipoFondo }>(
      { estado: T, numero: T, motivo: TN, revisado_en: TN, id_fondo: I, tipo: T },
      tx,
    )`
      SELECT r.estado::text AS estado, r.numero::text AS numero, r.motivo::text AS motivo, r.revisado_en::text AS revisado_en, r.id_fondo, f.tipo::text AS tipo
        FROM caja_rendicion r JOIN caja_fondo f ON f.id = r.id_fondo WHERE r.id = ${id}::int FOR UPDATE OF r`;
    if (!r) throw new NotFoundException(`La rendición ${id} no existe`);
    return { ...r, revisado: r.revisado_en !== null };
  }

  /** Ningún gasto pasa sin centro de costos ni evidencia (o la autorización de Administración). */
  private async exigirCompletos(id: number, tx: Tx): Promise<void> {
    const gastos = await sqlTag(this.sql).rows<{ descripcion: string; id_centro_costo: number | null; archivos: number; sin_evidencia_nota: string | null }>(
      { descripcion: T, id_centro_costo: IN, archivos: I, sin_evidencia_nota: TN },
      tx,
    )`
      SELECT g.descripcion::text AS descripcion, g.id_centro_costo, (SELECT COUNT(*) FROM caja_gasto_archivo a WHERE a.id_gasto = g.id)::int AS archivos,
             g.sin_evidencia_nota::text AS sin_evidencia_nota
        FROM caja_gasto g WHERE g.id_rendicion = ${id}::int ORDER BY g.fecha, g.id`;
    const problema = errorRendicion(gastos);
    if (problema) throw new ConflictException(problema);
  }

  /**
   * Aprueba y genera un documento CCH por empresa (sin IGV, a nombre del responsable del fondo), que entra al circuito de pagos de
   * Tesorería. El documento queda en un centro de costos solo si todos los gastos de esa empresa son de él.
   */
  private async aprobar(id: number, r: { numero: string; motivo: string | null; id_fondo: number; tipo: TipoFondo }, quien: string, tx: Tx): Promise<void> {
    const q = sqlTag(this.sql);
    const [fondo] = await q.rows<{ responsable: string; id_trabajador: number; obra: string | null }>({ responsable: T, id_trabajador: I, obra: TN }, tx)`
      SELECT COALESCE(a."Anexo", 'responsable')::text AS responsable, f.id_trabajador, c.centro_costo::text AS obra
        FROM caja_fondo f LEFT JOIN anexos a ON a.id = f.id_trabajador LEFT JOIN "CentroCostos" c ON c.id = f.id_centro_costo
       WHERE f.id = ${r.id_fondo}::int`;
    // La empresa de cada gasto queda fija al aprobar (la suya; si no, la de su centro de costos o la del fondo).
    await q.run(tx)`
      UPDATE caja_gasto g
         SET id_empresa = COALESCE((SELECT c.id_empresa FROM "CentroCostos" c WHERE c.id = g.id_centro_costo), (SELECT f.id_empresa FROM caja_fondo f WHERE f.id = g.id_fondo))
       WHERE g.id_rendicion = ${id}::int AND g.id_empresa IS NULL`;
    const gastos = await q.rows<{ id_empresa: number | null; id_centro_costo: number | null; monto: string }>({ id_empresa: IN, id_centro_costo: IN, monto: T }, tx)`
      SELECT g.id_empresa, g.monto::text AS monto,
             CASE WHEN (SELECT COUNT(DISTINCT rp.id_centro_costo) FROM caja_gasto_reparto rp WHERE rp.id_gasto = g.id) > 1 THEN NULL ELSE g.id_centro_costo END AS id_centro_costo
        FROM caja_gasto g WHERE g.id_rendicion = ${id}::int`;
    const grupos = agruparPorEmpresa(gastos.map((g) => ({ ...g, monto: Number(g.monto) })));
    if (grupos.length === 0 || grupos.some((g) => !(g.monto > 0))) throw new ConflictException('La rendición no tiene importe: no se puede aprobar');

    const [modelo] = await q.rows<{ nuevo: boolean }>({ nuevo: B }, tx)`SELECT (modelo::text = 'NUEVO') AS nuevo FROM caja_fondo WHERE id = ${r.id_fondo}::int`;
    if (modelo?.nuevo) return this.aprobarNuevo(id, r, fondo, grupos, quien, tx);

    const concepto =
      r.tipo === 'REEMBOLSO'
        ? `Reembolso de gastos ${r.numero} · ${fondo.responsable}`
        : r.tipo === 'FONDO_FIJO'
          ? `Rendición de fondo fijo ${r.numero} · ${fondo.obra ?? 'obra'} · a cargo de ${fondo.responsable}`
          : `Rendición de caja chica ${r.numero} · fondo de ${fondo.responsable}`;
    for (const grupo of grupos) {
      const doc = await insertarDocumentoOrigen(this.sql, this.ledger, tx, {
        clase: 'CAJA_CHICA',
        tipoOc: null,
        idCentroCosto: grupo.id_centro_costo,
        idFase: null,
        idArea: null,
        idAnexo: fondo.id_trabajador,
        idCategoria: null,
        fechaEmision: hoyLima(),
        formaPago: null,
        monedaId: 'PEN',
        monedaSimbolo: 'S/',
        monto: grupo.monto,
        afectoIgv: false,
        diasCredito: null,
        fechaVencimiento: null,
        comentarios: r.motivo ? `${concepto} · ${r.motivo}` : concepto,
        idRequerimiento: null,
        idCotizacion: null,
        idEmpresa: grupo.id_empresa,
        lineas: [],
      });
      await q.run(tx)`
        INSERT INTO caja_rendicion_documento (id_rendicion, id_empresa, id_documento_origen, numero_documento, monto)
        VALUES (${id}::int, NULLIF(${grupo.id_empresa ?? 0}::int, 0), ${doc.id}::int, ${doc.numero_documento}::text, ${String(grupo.monto)}::numeric)`;
    }
    await q.run(tx)`
      UPDATE caja_rendicion SET estado = 'APROBADA', comentario = NULL, aprobado_por = ${quien}::text, aprobado_en = now() WHERE id = ${id}::int`;
  }

  /**
   * Modelo nuevo: el dinero ya salió con el documento de apertura, así que la rendición no genera documentos por lo gastado: los gastos
   * quedan imputados por empresa (se ven agrupados en la rendición). Solo si lo rendido supera lo entregado nace un documento por el
   * exceso, que Tesorería le devuelve al trabajador; sin exceso la rendición queda pagada al aprobarse.
   */
  private async aprobarNuevo(
    id: number,
    r: { numero: string; id_fondo: number },
    fondo: { responsable: string; id_trabajador: number },
    grupos: readonly { id_empresa: number | null; id_centro_costo: number | null; monto: number }[],
    quien: string,
    tx: Tx,
  ): Promise<void> {
    const q = sqlTag(this.sql);
    const [f] = await q.rows<{ entregado: string; apertura: number | null; apertura_numero: string | null; id_empresa: number | null; rendido: string; ya_exceso: string }>(
      { entregado: T, apertura: IN, apertura_numero: TN, id_empresa: IN, rendido: T, ya_exceso: T },
      tx,
    )`
      SELECT fo.monto_entregado::text AS entregado, fo.id_documento_apertura AS apertura, ap.numero_documento::text AS apertura_numero, fo.id_empresa,
             COALESCE((SELECT SUM(g.monto) FROM caja_gasto g JOIN caja_rendicion x ON x.id = g.id_rendicion
                        WHERE g.id_fondo = fo.id AND (x.id = ${id}::int OR x.estado::text IN ('APROBADA', 'PAGADA'))), 0)::text AS rendido,
             COALESCE((SELECT SUM(d.monto) FROM caja_rendicion_documento d JOIN caja_rendicion x ON x.id = d.id_rendicion
                        WHERE x.id_fondo = fo.id AND x.estado::text IN ('APROBADA', 'PAGADA')), 0)::text AS ya_exceso
        FROM caja_fondo fo
             LEFT JOIN "documentosOrigen" ap ON ap.id = fo.id_documento_apertura
       WHERE fo.id = ${r.id_fondo}::int
       FOR UPDATE OF fo`;
    if (f.apertura) {
      const s = (await saldosPago(this.sql, [f.apertura], tx)).get(f.apertura);
      if (!s || s.PROVEEDOR.pagado + 0.005 < Number(f.entregado)) {
        throw new ConflictException('El documento de apertura de esta caja aún no está pagado por Tesorería: no se puede aprobar la rendición.');
      }
    }
    const exceso = r2(excesoDeCaja(Number(f.entregado), Number(f.rendido)) - Number(f.ya_exceso));
    if (exceso > 0) {
      let numeroDocumento: string | undefined;
      if (f.apertura_numero) {
        const usados = await q.rows<{ numero: string }>({ numero: T }, tx)`
          SELECT numero_documento::text AS numero
            FROM "documentosOrigen"
           WHERE UPPER(numero_documento) LIKE UPPER(${f.apertura_numero.trim()}::text) || '-%'`;
        numeroDocumento = siguienteNumeroExceso(f.apertura_numero, usados.map((u) => u.numero));
      }
      const doc = await insertarDocumentoOrigen(this.sql, this.ledger, tx, {
        clase: 'CAJA_CHICA',
        numeroDocumento,
        tipoOc: null,
        idCentroCosto: null,
        idFase: null,
        idArea: null,
        idAnexo: fondo.id_trabajador,
        idCategoria: null,
        fechaEmision: hoyLima(),
        formaPago: null,
        monedaId: 'PEN',
        monedaSimbolo: 'S/',
        monto: exceso,
        afectoIgv: false,
        diasCredito: null,
        fechaVencimiento: null,
        comentarios: `Exceso de caja chica ${r.numero} · a favor de ${fondo.responsable} (gastó más de lo entregado)`,
        idRequerimiento: null,
        idCotizacion: null,
        idEmpresa: f.id_empresa ?? grupos[0]?.id_empresa ?? null,
        lineas: [],
      });
      await q.run(tx)`
        INSERT INTO caja_rendicion_documento (id_rendicion, id_empresa, id_documento_origen, numero_documento, monto)
        VALUES (${id}::int, NULLIF(${f.id_empresa ?? 0}::int, 0), ${doc.id}::int, ${doc.numero_documento}::text, ${String(exceso)}::numeric)`;
      await q.run(tx)`UPDATE caja_rendicion SET estado = 'APROBADA', comentario = NULL, aprobado_por = ${quien}::text, aprobado_en = now() WHERE id = ${id}::int`;
      return;
    }
    await q.run(tx)`
      UPDATE caja_rendicion
         SET estado = 'PAGADA', comentario = NULL, aprobado_por = ${quien}::text, aprobado_en = now(), pagado_por = 'Sin pago pendiente', pagado_en = now()
       WHERE id = ${id}::int`;
  }

  /** Anular una rendición aprobada anula sus documentos CCH, siempre que Tesorería aún no haya programado ni pagado ninguno. */
  private async anularDocumentos(id: number, numero: string, tx: Tx): Promise<void> {
    const q = sqlTag(this.sql);
    const documentos = await q.rows<{ id: number; numero: string }>({ id: I, numero: T }, tx)`
      SELECT id_documento_origen AS id, numero_documento::text AS numero FROM caja_rendicion_documento WHERE id_rendicion = ${id}::int`;
    if (documentos.length === 0) return;
    const saldos = await saldosPago(this.sql, documentos.map((d) => d.id), tx);
    for (const d of documentos) {
      const s = saldos.get(d.id);
      if (s && (s.PROVEEDOR.pagado > 0 || s.PROVEEDOR.programado > 0)) {
        throw new ConflictException(`El documento ${d.numero} ya tiene un pago programado o pagado en Tesorería: anule primero ese pago`);
      }
    }
    for (const d of documentos) {
      await q.run(tx)`
        UPDATE "documentosOrigen" SET estado = 'ANULADO', comentarios = COALESCE(comentarios || E'\n', '') || ${`ANULADO: se anuló la rendición ${numero}`}::text
         WHERE id = ${d.id}::int`;
    }
  }

  /** Solo una rendición en borrador se elimina; sus gastos vuelven a quedar sin rendir. */
  async eliminar(id: number): Promise<{ deleted: boolean; id: number }> {
    await this.db.transaction(async (tx) => {
      const r = await this.bloquear(id, tx);
      if (r.estado !== 'BORRADOR') throw new ConflictException('Solo se elimina una rendición en borrador. Las demás se anulan.');
      await this.liberarGastos(id, tx);
      await sqlTag(this.sql).run(tx)`DELETE FROM caja_rendicion WHERE id = ${id}::int`;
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
      SELECT r.id, r.numero::text AS numero, r.id_fondo, f.tipo::text AS tipo_fondo, f.id_trabajador,
             COALESCE(a."Anexo", 'Trabajador ' || f.id_trabajador::text)::text AS responsable, ar.nombre::text AS area,
             f.empresa::text AS empresa, f.monto_entregado::text AS monto_fondo, r.desde::text AS desde, r.hasta::text AS hasta, r.estado::text AS estado, r.comentario::text AS comentario,
             r.motivo::text AS motivo, r.id_solicitado_por, s."Anexo"::text AS solicitado_por,
             COALESCE((SELECT SUM(g.monto) FROM caja_gasto g WHERE g.id_rendicion = r.id), 0)::text AS total,
             (SELECT COUNT(*) FROM caja_gasto g WHERE g.id_rendicion = r.id)::int AS cantidad,
             COALESCE((SELECT SUM(round(rp.monto * rp.porcentaje_deducible / 100, 2)) FROM caja_gasto_reparto rp JOIN caja_gasto g ON g.id = rp.id_gasto
                        WHERE g.id_rendicion = r.id AND rp.porcentaje_deducible > 0
                          AND COALESCE((SELECT d.estado::text FROM deductivo_proveedor d WHERE d.id_caja_gasto_reparto = rp.id ORDER BY d.id DESC LIMIT 1), '') <> 'ANULADO'), 0)::text AS a_descontar,
             r.elaborado_por::text AS elaborado_por, r.revisado_por::text AS revisado_por, r.revisado_en::text AS revisado_en,
             r.aprobado_por::text AS aprobado_por, r.aprobado_en::text AS aprobado_en,
             r.pagado_por::text AS pagado_por, r.pagado_en::text AS pagado_en, r.created_at::text AS creado
        FROM caja_rendicion r JOIN caja_fondo f ON f.id = r.id_fondo LEFT JOIN anexos a ON a.id = f.id_trabajador
             LEFT JOIN trabajador t ON t.id_anexo = f.id_trabajador LEFT JOIN area ar ON ar.id = t.id_area
             LEFT JOIN anexos s ON s.id = r.id_solicitado_por
       WHERE (${idFondo}::int = 0 OR r.id_fondo = ${idFondo}::int) AND (${id}::int = 0 OR r.id = ${id}::int) ORDER BY r.id DESC`;
  }

  private async fila(id: number): Promise<FilaRendicion> {
    const [f] = await this.leer(0, id);
    if (!f) throw new NotFoundException(`La rendición ${id} no existe`);
    return f;
  }
}
