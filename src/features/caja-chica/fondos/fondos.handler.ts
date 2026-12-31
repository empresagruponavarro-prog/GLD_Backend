import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { AuthUser } from '../../../platform/auth/jwt/auth-user.js';
import { DB, type Database } from '../../../prisma/prisma.module.js';
import { AlmacenSql, B, I, IN, T, TN, sqlTag, type Tx } from '../../almacen/shared/almacen-sql.js';
import { InventarioLedger } from '../../almacen/shared/inventario-ledger.js';
import { insertarDocumentoOrigen } from '../../documentos/shared/documento-origen-insert.js';
import { saldosPago } from '../../tesoreria/shared/do-saldos-pago.js';
import { AccesoCajaService, type Identidad } from '../shared/acceso-caja.service.js';
import { insertarFondoCajaChica } from '../shared/crear-fondo.js';
import {
  errorAjuste,
  errorCierre,
  errorCierreNuevo,
  errorDeposito,
  excesoDeCaja,
  hoyLima,
  r2,
  saldoDelFondo,
  sobranteDeCaja,
  type EstadoFondo,
  type ModeloCaja,
  type TipoFondo,
} from '../caja-chica.reglas.js';
import { SincronizarPagosService } from '../shared/sincronizar-pagos.service.js';
import type { AjustarFondoDto, CreateFondoDto, DepositoSobranteDto } from './fondos.dto.js';

interface FilaFondo {
  id: number;
  id_trabajador: number;
  responsable: string;
  area: string | null;
  empresa: string;
  entregado: string;
  fecha: string;
  estado: EstadoFondo;
  tipo: TipoFondo;
  modelo: ModeloCaja;
  apertura_id: number | null;
  apertura_numero: string | null;
  gastado: string;
  id_centro_costo: number | null;
  centro_costo: string | null;
  tope: string | null;
  emergencia: string | null;
  jefe: number | null;
  dev_fecha: string | null;
  dev_monto: string | null;
  dev_operacion: string | null;
}

interface FilaAjuste {
  id: number;
  id_fondo: number;
  concepto: 'MONTO' | 'TOPE';
  anterior: string;
  nuevo: string;
  motivo: string;
  por: string | null;
  creado: string;
}

export interface AjusteDto {
  id: number;
  /** `TOPE`: cambió el tope por gasto del fondo fijo; `MONTO`: el monto entregado. */
  concepto: 'MONTO' | 'TOPE';
  monto_anterior: string;
  monto_nuevo: string;
  motivo: string;
  registrado_por: string | null;
  fecha: string;
}

export interface FondoDto {
  id: number;
  id_trabajador: number;
  responsable: string;
  area: string | null;
  empresa: string;
  monto_entregado: string;
  fecha: string;
  estado: EstadoFondo;
  /** `REEMBOLSO` no tiene dinero entregado ni saldo: lo gastado es lo que falta reembolsar. */
  tipo: TipoFondo;
  /** `NUEVO`: la apertura tiene su documento y el exceso y el sobrante se saldan al cerrar. `ANTERIOR`: el CCH nace al aprobar la rendición. */
  modelo: ModeloCaja;
  /** Modelo nuevo: el documento de apertura y si Tesorería ya lo pagó. */
  apertura: { numero: string; pagada: boolean } | null;
  /** Modelo nuevo: lo gastado de más (se le devuelve al trabajador) y lo que sobra (lo deposita el trabajador). */
  exceso: string;
  sobrante: string;
  gastado_sin_reponer: string;
  saldo: string;
  /** Solo en el fondo fijo: su obra, el tope por gasto y, si se constituyó antes de la ejecución, el motivo de la emergencia. */
  id_centro_costo: number | null;
  centro_costo: string | null;
  tope_gasto: string | null;
  emergencia_motivo: string | null;
  /** Quién es el usuario que consulta: responsable del fondo y jefe de proyecto de su obra. */
  es_responsable: boolean;
  es_jefe: boolean;
  /** Saldo devuelto al cerrar un fondo fijo. */
  devolucion: { fecha: string; monto: string; nro_operacion: string } | null;
  ajustes: AjusteDto[];
}

export interface ResponsableDto {
  id: number;
  nombre: string;
  area: string | null;
}

export interface EmpresaDto {
  id: number;
  nombre: string;
  ruc: string | null;
}

const SPEC_FONDO = {
  id: I, id_trabajador: I, responsable: T, area: TN, empresa: T, entregado: T, fecha: T, estado: T, tipo: T, modelo: T, apertura_id: IN, apertura_numero: TN, gastado: T, id_centro_costo: IN, centro_costo: TN,
  tope: TN, emergencia: TN, jefe: IN, dev_fecha: TN, dev_monto: TN, dev_operacion: TN,
} as const;

const m2 = (n: number): string => r2(n).toFixed(2);

/** Fondos de caja chica: constituir, ajustar el monto, cerrar y consultar el saldo. */
@Injectable()
export class FondosHandler {
  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly sql: AlmacenSql,
    private readonly pagos: SincronizarPagosService,
    private readonly acceso: AccesoCajaService,
    private readonly ledger: InventarioLedger,
  ) {}

  async listar(user?: AuthUser): Promise<FondoDto[]> {
    await this.pagos.sincronizar();
    return this.leer(0, user ? await this.acceso.identidad(user) : undefined);
  }

  async obtener(id: number, user?: AuthUser): Promise<FondoDto> {
    const [f] = await this.leer(id, user ? await this.acceso.identidad(user) : undefined);
    if (!f) throw new NotFoundException(`El fondo ${id} no existe`);
    return f;
  }

  /** Fondos fijos de una obra (el abierto primero). */
  async deObra(idCentroCosto: number, user?: AuthUser): Promise<FondoDto[]> {
    await this.pagos.sincronizar();
    const todos = await this.leer(0, user ? await this.acceso.identidad(user) : undefined);
    return todos.filter((f) => f.tipo === 'FONDO_FIJO' && f.id_centro_costo === idCentroCosto).sort((a, b) => Number(b.estado === 'ABIERTO') - Number(a.estado === 'ABIERTO') || b.id - a.id);
  }

  /** Fondos con su saldo; `id` = 0 trae todos. */
  private async leer(id: number, yo?: Identidad): Promise<FondoDto[]> {
    const q = sqlTag(this.sql);
    const filas = await q.rows<FilaFondo>(SPEC_FONDO)`
  SELECT f.id, f.id_trabajador, COALESCE(a."Anexo", 'Trabajador ' || f.id_trabajador::text)::text AS responsable, ar.nombre::text AS area,
         f.empresa::text AS empresa, f.monto_entregado::text AS entregado, f.fecha::text AS fecha, f.estado::text AS estado, f.tipo::text AS tipo, f.modelo::text AS modelo, f.id_documento_apertura AS apertura_id, ap.numero_documento::text AS apertura_numero,
         COALESCE((SELECT SUM(g.monto) FROM caja_gasto g WHERE g.id_fondo = f.id AND NOT g.repuesto), 0)::text AS gastado,
         f.id_centro_costo, cc.centro_costo::text AS centro_costo, f.tope_gasto::text AS tope, f.emergencia_motivo::text AS emergencia, ob.id_jefe_proyecto AS jefe,
         dv.fecha::text AS dev_fecha, dv.monto::text AS dev_monto, dv.nro_operacion::text AS dev_operacion
    FROM caja_fondo f LEFT JOIN anexos a ON a.id = f.id_trabajador
         LEFT JOIN "documentosOrigen" ap ON ap.id = f.id_documento_apertura
         LEFT JOIN "CentroCostos" cc ON cc.id = f.id_centro_costo
         LEFT JOIN obra_datos_generales ob ON ob.id_centro_costo = f.id_centro_costo
         LEFT JOIN caja_fondo_devolucion dv ON dv.id_fondo = f.id
         LEFT JOIN trabajador t ON t.id_anexo = f.id_trabajador LEFT JOIN area ar ON ar.id = t.id_area
     WHERE (${id}::int = 0 OR f.id = ${id}::int) ORDER BY f.id DESC`;
    return this.armar(filas, yo);
  }

  /** Trabajadores activos (anexos de tipo Trabajador): de entre ellos se elige a quien queda a cargo del fondo. */
  async responsables(): Promise<ResponsableDto[]> {
    const q = sqlTag(this.sql);
    return q.rows<ResponsableDto>({ id: I, nombre: T, area: TN })`
      SELECT a.id, a."Anexo"::text AS nombre, ar.nombre::text AS area
        FROM anexos a LEFT JOIN trabajador t ON t.id_anexo = a.id LEFT JOIN area ar ON ar.id = t.id_area
       WHERE a."tipoAnexo"::text = 'Trabajador' AND a.estado AND a."Anexo" IS NOT NULL ORDER BY a."Anexo"`;
  }

  /** Empresas del grupo, para indicar a cuál pertenece el fondo. */
  async empresas(): Promise<EmpresaDto[]> {
    const q = sqlTag(this.sql);
    return q.rows<EmpresaDto>({ id: I, nombre: T, ruc: TN })`SELECT id_empresa AS id, razon_social::text AS nombre, ruc::text AS ruc FROM empresas WHERE razon_social IS NOT NULL ORDER BY razon_social`;
  }

  async crear(dto: CreateFondoDto, user?: AuthUser): Promise<FondoDto> {
    const quien = user?.usuario ?? 'SISTEMA';
    const id = await this.db.transaction((tx) =>
      insertarFondoCajaChica(this.sql, tx, {
        idTrabajador: dto.id_trabajador,
        monto: dto.monto,
        fecha: dto.fecha,
        empresa: dto.empresa,
        idEmpresa: dto.id_empresa,
        registradoPor: quien,
      }).then(async (idFondo) => {
        await this.abrirConDocumento(idFondo, tx);
        return idFondo;
      }),
    );
    return this.obtener(id);
  }

  /**
   * Modelo nuevo: al entregar el dinero nace el documento de apertura (clase CAJA_CHICA) por el monto entregado y con la fecha de la
   * entrega; Tesorería lo programa y paga. La caja queda marcada para rendirse contra ese documento.
   */
  private async abrirConDocumento(idFondo: number, tx: Tx): Promise<void> {
    const q = sqlTag(this.sql);
    const [f] = await q.rows<{ id_trabajador: number; id_empresa: number | null; monto: string; fecha: string; responsable: string }>(
      { id_trabajador: I, id_empresa: IN, monto: T, fecha: T, responsable: T },
      tx,
    )`
      SELECT f.id_trabajador, f.id_empresa, f.monto_entregado::text AS monto, f.fecha::text AS fecha, COALESCE(a."Anexo", 'responsable')::text AS responsable
        FROM caja_fondo f LEFT JOIN anexos a ON a.id = f.id_trabajador WHERE f.id = ${idFondo}::int`;
    const doc = await insertarDocumentoOrigen(this.sql, this.ledger, tx, {
      clase: 'CAJA_CHICA',
      tipoOc: null,
      idCentroCosto: null,
      idFase: null,
      idArea: null,
      idAnexo: f.id_trabajador,
      idCategoria: null,
      fechaEmision: f.fecha,
      formaPago: null,
      monedaId: 'PEN',
      monedaSimbolo: 'S/',
      monto: Number(f.monto),
      afectoIgv: false,
      diasCredito: null,
      fechaVencimiento: null,
      comentarios: `Apertura de caja chica · fondo de ${f.responsable}`,
      idRequerimiento: null,
      idCotizacion: null,
      idEmpresa: f.id_empresa,
      lineas: [],
    });
    await q.run(tx)`UPDATE caja_fondo SET modelo = 'NUEVO', id_documento_apertura = ${doc.id}::int WHERE id = ${idFondo}::int`;
  }

  /** El fondo de reembolso del trabajador (RN-33): el que tiene abierto o uno nuevo, sin dinero entregado. */
  async reembolso(idTrabajador: number, user?: AuthUser): Promise<FondoDto> {
    const quien = user?.usuario ?? 'SISTEMA';
    const id = await this.db.transaction(async (tx) => {
      const q = sqlTag(this.sql);
      // La fila del trabajador se bloquea: dos peticiones a la vez no crean dos fondos.
      const [u] = await q.rows<{ id: number }>({ id: I }, tx)`
        SELECT a.id FROM anexos a WHERE a.id = ${idTrabajador}::int AND a."tipoAnexo"::text = 'Trabajador' AND a.estado FOR UPDATE`;
      if (!u) throw new BadRequestException('Quien pide el reembolso no es un trabajador activo');
      const [abierto] = await q.rows<{ id: number }>({ id: I }, tx)`
        SELECT id FROM caja_fondo WHERE id_trabajador = ${idTrabajador}::int AND estado::text = 'ABIERTO' AND tipo::text = 'REEMBOLSO'`;
      if (abierto) return abierto.id;
      const [fila] = await q.rows<{ id: number }>({ id: I }, tx)`
        INSERT INTO caja_fondo (id_trabajador, empresa, tipo, monto_entregado, fecha, registrado_por)
        VALUES (${idTrabajador}::int, '', 'REEMBOLSO', 0, ${hoyLima()}::date, ${quien}::text)
        RETURNING id`;
      return fila.id;
    });
    return this.obtener(id);
  }

  async ajustar(id: number, dto: AjustarFondoDto, user?: AuthUser): Promise<FondoDto> {
    const quien = user?.usuario ?? 'SISTEMA';
    await this.db.transaction(async (tx) => {
      const f = await this.bloquear(id, tx);
      if (f.tipo === 'REEMBOLSO') throw new ConflictException('El reembolso no tiene un monto entregado que ajustar.');
      if (f.modelo === 'NUEVO') throw new ConflictException('El monto de esta caja ya tiene su documento de apertura: si se gasta más, el exceso se rinde y se le devuelve al trabajador.');
      const q = sqlTag(this.sql);
      const [r] = await q.rows<{ n: number }>({ n: I }, tx)`
        SELECT COUNT(*)::int AS n FROM caja_rendicion WHERE id_fondo = ${id}::int AND estado::text IN ('BORRADOR', 'EN_REVISION', 'OBSERVADA')`;
      const problema = errorAjuste(dto.monto, dto.motivo, { estado: f.estado, entregado: f.entregado, gastadoSinReponer: f.gastado, rendicionesSinAprobar: r.n });
      if (problema) throw new ConflictException(problema);
      await q.run(tx)`
        INSERT INTO caja_fondo_ajuste (id_fondo, monto_anterior, monto_nuevo, motivo, registrado_por)
        VALUES (${id}::int, ${String(f.entregado)}::numeric, ${String(dto.monto)}::numeric, ${dto.motivo.trim()}::text, ${quien}::text)`;
      await q.run(tx)`UPDATE caja_fondo SET monto_entregado = ${String(dto.monto)}::numeric WHERE id = ${id}::int`;
    });
    return this.obtener(id);
  }

  async cerrar(id: number): Promise<FondoDto> {
    await this.db.transaction(async (tx) => {
      const f = await this.bloquear(id, tx);
      if (f.tipo === 'FONDO_FIJO') throw new ConflictException('El fondo fijo se cierra desde la obra, registrando la devolución de su saldo.');
      if (f.modelo === 'NUEVO') {
        const p = await this.problemaCierreNuevo(id, f, tx);
        if (p) throw new ConflictException(p);
        await sqlTag(this.sql).run(tx)`UPDATE caja_fondo SET estado = 'CERRADO' WHERE id = ${id}::int`;
        return;
      }
      const problema = errorCierre(f.estado, f.gastado);
      if (problema) throw new ConflictException(problema);
      const q = sqlTag(this.sql);
      const [r] = await q.rows<{ n: number }>({ n: I }, tx)`
        SELECT COUNT(*)::int AS n FROM caja_rendicion WHERE id_fondo = ${id}::int AND estado::text IN ('BORRADOR', 'EN_REVISION', 'OBSERVADA', 'APROBADA')`;
      if (r.n > 0) throw new ConflictException('Hay rendiciones sin terminar (sin aprobar o sin pagar). Termínelas antes de cerrar el fondo.');
      await q.run(tx)`UPDATE caja_fondo SET estado = 'CERRADO' WHERE id = ${id}::int`;
    });
    return this.obtener(id);
  }

  /** Lo que falta para cerrar (o para depositar) una caja del modelo nuevo; la fila del fondo ya viene bloqueada. */
  private async contextoNuevo(id: number, f: { estado: EstadoFondo; entregado: number; gastado: number }, tx: Tx) {
    const q = sqlTag(this.sql);
    const [c] = await q.rows<{ apertura: number | null; sin_rendir: number; en_curso: number; depositado: boolean }>({ apertura: IN, sin_rendir: I, en_curso: I, depositado: B }, tx)`
      SELECT fo.id_documento_apertura AS apertura,
             (SELECT COUNT(*)::int FROM caja_gasto g WHERE g.id_fondo = fo.id AND g.id_rendicion IS NULL) AS sin_rendir,
             (SELECT COUNT(*)::int FROM caja_rendicion r WHERE r.id_fondo = fo.id AND r.estado::text IN ('BORRADOR', 'EN_REVISION', 'OBSERVADA', 'APROBADA')) AS en_curso,
             EXISTS (SELECT 1 FROM caja_fondo_devolucion dv WHERE dv.id_fondo = fo.id) AS depositado
        FROM caja_fondo fo WHERE fo.id = ${id}::int`;
    let aperturaPagada = false;
    if (c.apertura) {
      const s = (await saldosPago(this.sql, [c.apertura], tx)).get(c.apertura);
      aperturaPagada = s !== undefined && s.PROVEEDOR.pagado + 0.005 >= f.entregado;
    }
    return {
      estado: f.estado,
      aperturaPagada,
      gastosSinRendir: c.sin_rendir,
      rendicionesSinTerminar: c.en_curso,
      sobrante: sobranteDeCaja(f.entregado, f.gastado),
      depositado: c.depositado,
    };
  }

  private async problemaCierreNuevo(id: number, f: { estado: EstadoFondo; entregado: number; gastado: number }, tx: Tx): Promise<string | null> {
    return errorCierreNuevo(await this.contextoNuevo(id, f, tx));
  }

  /** Modelo nuevo: el trabajador registra el depósito del sobrante (monto exacto, fecha y número de operación). */
  async depositarSobrante(id: number, dto: DepositoSobranteDto, user?: AuthUser): Promise<FondoDto> {
    const quien = user?.usuario ?? 'SISTEMA';
    await this.acceso.exigirEnFondo(user, 'crear', id);
    await this.pagos.sincronizar();
    await this.db.transaction(async (tx) => {
      const f = await this.bloquear(id, tx);
      if (f.modelo !== 'NUEVO') throw new ConflictException('Solo las cajas del modelo nuevo registran el depósito del sobrante.');
      const c = await this.contextoNuevo(id, f, tx);
      const problema = errorDeposito(dto.monto, dto.fecha, dto.nro_operacion, hoyLima(), {
        estado: f.estado,
        gastosSinRendir: c.gastosSinRendir,
        rendicionesSinTerminar: c.rendicionesSinTerminar,
        sobrante: c.sobrante,
        yaDepositado: c.depositado,
      });
      if (problema) throw new ConflictException(problema);
      await sqlTag(this.sql).run(tx)`
        INSERT INTO caja_fondo_devolucion (id_fondo, fecha, monto, nro_operacion, registrado_por)
        VALUES (${id}::int, ${dto.fecha}::date, ${String(dto.monto)}::numeric, ${dto.nro_operacion.trim()}::text, ${quien}::text)`;
    });
    return this.obtener(id);
  }

  /** Lee el fondo con su saldo bloqueando la fila: serializa gastos, ajustes y cierre. */
  private async bloquear(id: number, tx: Tx): Promise<{ estado: EstadoFondo; tipo: TipoFondo; modelo: ModeloCaja; entregado: number; gastado: number }> {
    const q = sqlTag(this.sql);
    const [f] = await q.rows<{ estado: EstadoFondo; tipo: TipoFondo; modelo: ModeloCaja; entregado: string; gastado: string }>({ estado: T, tipo: T, modelo: T, entregado: T, gastado: T }, tx)`
      SELECT f.estado::text AS estado, f.tipo::text AS tipo, f.modelo::text AS modelo, f.monto_entregado::text AS entregado,
             COALESCE((SELECT SUM(g.monto) FROM caja_gasto g WHERE g.id_fondo = f.id AND NOT g.repuesto), 0)::text AS gastado
        FROM caja_fondo f WHERE f.id = ${id}::int FOR UPDATE OF f`;
    if (!f) throw new NotFoundException(`El fondo ${id} no existe`);
    return { estado: f.estado, tipo: f.tipo, modelo: f.modelo, entregado: Number(f.entregado), gastado: Number(f.gastado) };
  }

  private async armar(filas: FilaFondo[], yo?: Identidad): Promise<FondoDto[]> {
    if (filas.length === 0) return [];
    const q = sqlTag(this.sql);
    const ajustes = await q.rows<FilaAjuste>({ id: I, id_fondo: I, concepto: T, anterior: T, nuevo: T, motivo: T, por: TN, creado: T })`
      SELECT id, id_fondo, concepto::text AS concepto, monto_anterior::text AS anterior, monto_nuevo::text AS nuevo, motivo::text AS motivo, registrado_por::text AS por, created_at::text AS creado
        FROM caja_fondo_ajuste ORDER BY id DESC`;
    const idsApertura = filas.flatMap((f) => (f.apertura_id ? [f.apertura_id] : []));
    const pagos = idsApertura.length > 0 ? await saldosPago(this.sql, idsApertura) : new Map<number, { PROVEEDOR: { pagado: number } }>();
    return filas.map((f) => {
      const entregado = Number(f.entregado);
      const gastado = Number(f.gastado);
      const nuevo = f.modelo === 'NUEVO';
      const pagado = f.apertura_id ? (pagos.get(f.apertura_id)?.PROVEEDOR.pagado ?? 0) : 0;
      return {
        id: f.id,
        id_trabajador: f.id_trabajador,
        responsable: f.responsable,
        area: f.area,
        empresa: f.empresa,
        monto_entregado: m2(entregado),
        fecha: f.fecha,
        estado: f.estado,
        tipo: f.tipo,
        modelo: f.modelo,
        apertura: nuevo && f.apertura_numero ? { numero: f.apertura_numero, pagada: pagado + 0.005 >= entregado } : null,
        exceso: m2(nuevo ? excesoDeCaja(entregado, gastado) : 0),
        sobrante: m2(nuevo && f.dev_fecha === null ? sobranteDeCaja(entregado, gastado) : 0),
        gastado_sin_reponer: m2(gastado),
        saldo: m2(f.tipo === 'REEMBOLSO' || f.dev_fecha !== null ? 0 : saldoDelFondo(entregado, gastado)),
        id_centro_costo: f.id_centro_costo,
        centro_costo: f.centro_costo,
        tope_gasto: f.tope === null ? null : m2(Number(f.tope)),
        emergencia_motivo: f.emergencia,
        es_responsable: (yo?.idTrabajador ?? 0) > 0 && yo?.idTrabajador === f.id_trabajador,
        es_jefe: (yo?.idTrabajador ?? 0) > 0 && yo?.idTrabajador === f.jefe,
        devolucion: f.dev_fecha === null ? null : { fecha: f.dev_fecha, monto: m2(Number(f.dev_monto)), nro_operacion: f.dev_operacion ?? '' },
        ajustes: ajustes
          .filter((a) => a.id_fondo === f.id)
          .map((a) => ({ id: a.id, concepto: a.concepto, monto_anterior: m2(Number(a.anterior)), monto_nuevo: m2(Number(a.nuevo)), motivo: a.motivo, registrado_por: a.por, fecha: a.creado.slice(0, 10) })),
      };
    });
  }
}
