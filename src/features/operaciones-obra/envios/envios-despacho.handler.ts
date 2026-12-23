import { BadRequestException, ConflictException, Inject, Injectable } from '@nestjs/common';
import type { AuthUser } from '../../../platform/auth/jwt/auth-user.js';
import { DB, type Database } from '../../../prisma/prisma.module.js';
import { DocumentoHandler } from '../../almacen/documentos/documento.handler.js';
import type { CreateDocumentoDto } from '../../almacen/documentos/documento.dto.js';
import { PrestamoHandler } from '../../almacen/prestamos/prestamo.handler.js';
import { AlmacenSql, I, IN, T, TN, sqlTag, type Tx } from '../../almacen/shared/almacen-sql.js';
import { InventarioLedger } from '../../almacen/shared/inventario-ledger.js';
import { validarTrabajador } from '../../requerimientos/shared/requerimiento-eventos.js';
import { registrarEvento } from '../shared/control-avance/registrar-evento.js';
import { hoyLima } from '../shared/obra-shared.js';
import type {
  DespacharPrestamoDto,
  DespacharSalidaDto,
  DestinoPrestamoDto,
  IngresoClienteDto,
  LineaDespachoDto,
  LineaPendienteDespacho,
  PendientesEnvio,
  RetornoEnvio,
} from './envios-despacho.dto.js';
import { EnviosHandler, type FilaEnvio } from './envios.handler.js';
import { finVigenteDeObra } from './shared/alinear-prestamos.js';

const num = (v: string | number | null | undefined): number => Number(v ?? 0);
const fmt = (n: number): string => String(Math.round(n * 10000) / 10000);
const EPS = 1e-9;
const DIAS_PRESTAMO_POR_DEFECTO = 30;

/**
 * Lo que sale del almacén hacia la obra desde un envío aprobado (plan 20, F3): la PECOSA de lo que se queda (T-34), el préstamo de lo que
 * retorna (RN-74), el ingreso del material del cliente (RN-46) y el destino de lo prestado al terminar la obra (RN-75..78).
 */
@Injectable()
export class EnviosDespachoHandler {
  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly sql: AlmacenSql,
    private readonly ledger: InventarioLedger,
    private readonly envios: EnviosHandler,
    private readonly documentos: DocumentoHandler,
    private readonly prestamos: PrestamoHandler,
  ) {}

  // ---------------------------------------------------------------- lectura

  /** Lo que falta sacar (PECOSA y préstamo) o ingresar (material del cliente) en cada línea del envío. */
  async pendientes(idCentroCosto: number, idEnvio: number): Promise<PendientesEnvio> {
    const e = await this.envios.cargar(idCentroCosto, idEnvio);
    const detalle = await this.envios.obtener(idCentroCosto, idEnvio);
    const paquete = await this.envios.exigirPaquete(idCentroCosto).catch(() => null);
    const lineas = detalle.lineas ?? [];
    const de = (l: (typeof lineas)[number], pendiente: number): LineaPendienteDespacho => ({
      id_envio_detalle: l.id,
      id_producto: l.id_producto,
      codigo: l.codigo,
      descripcion: l.descripcion,
      unidad: l.unidad,
      pendiente: fmt(pendiente),
      stock_disponible: l.stock_disponible,
    });
    const abierto = e.aprobado_en !== null && !e.cerrado && !e.anulado;
    const salida: LineaPendienteDespacho[] = [];
    const prestamo: LineaPendienteDespacho[] = [];
    const ingreso: LineaPendienteDespacho[] = [];
    if (abierto) {
      for (const l of lineas) {
        const pend = num(l.pendiente_de_salida);
        if (e.origen === 'CLIENTE') {
          const faltaIngresar = num(l.cantidad) - num(l.recibida);
          if (faltaIngresar > EPS) ingreso.push(de(l, faltaIngresar));
          // Solo sale lo que ya ingresó.
          const disponible = Math.max(0, num(l.recibida) - num(l.despachada));
          if (disponible > EPS) salida.push(de(l, disponible));
        } else if (pend > EPS) {
          // Sale lo que ya hay en el almacén: lo del stock más lo recibido de la compra.
          const enAlmacen = Math.max(0, num(l.cantidad_almacen) + Math.min(num(l.recibida), num(l.a_comprar)) - num(l.despachada));
          const cantidad = Math.min(pend, enAlmacen);
          if (cantidad > EPS) (l.retorna ? prestamo : salida).push(de(l, cantidad));
        }
      }
    }
    return {
      id_envio: e.id,
      numero: e.numero,
      estado: detalle.estado,
      origen: e.origen,
      id_centro_costo: idCentroCosto,
      id_ppto_detalle_categoria: paquete?.id_subfase ?? null,
      salida,
      prestamo,
      ingreso,
    };
  }

  /** Líneas prestadas desde el envío, con lo devuelto y el destino que ya se les dio. */
  async retornos(idCentroCosto: number, idEnvio: number): Promise<RetornoEnvio[]> {
    await this.envios.cargar(idCentroCosto, idEnvio);
    const q = sqlTag(this.sql);
    const filas = await q.rows<Omit<RetornoEnvio, 'destinos'>>(
      {
        id_prestamo: I, prestamo: T, id_prestamo_detalle: I, id_producto: I, codigo: T, descripcion: T, cantidad: T, devuelta: T, pendiente: T,
        fecha_prevista_retorno: T, estado_prestamo: T,
      },
      undefined,
    )`
      SELECT pr.id AS id_prestamo, pr.numero::text AS prestamo, pd.id AS id_prestamo_detalle, pd.id_producto, p.codigo::text AS codigo, p.descripcion::text AS descripcion,
             pd.cantidad::text AS cantidad, pd.cantidad_devuelta::text AS devuelta, (pd.cantidad - pd.cantidad_devuelta)::text AS pendiente,
             pr.fecha_prevista_retorno::text AS fecha_prevista_retorno, pr.estado::text AS estado_prestamo
        FROM almacen_prestamo pr
        JOIN almacen_prestamo_detalle pd ON pd.id_prestamo = pr.id
        JOIN producto p ON p.id = pd.id_producto
       WHERE pr.id_obra_envio = ${idEnvio}::int AND pr.estado <> 'ANULADO'
       ORDER BY pr.id, pd.id`;
    const destinos = await q.rows<{ id: number; id_prestamo_detalle: number; condicion: string; cantidad: string; fecha: string; observaciones: string | null; id_prestamo_destino: number | null }>(
      { id: I, id_prestamo_detalle: I, condicion: T, cantidad: T, fecha: T, observaciones: TN, id_prestamo_destino: IN },
      undefined,
    )`
      SELECT r.id, r.id_prestamo_detalle, r.condicion::text AS condicion, r.cantidad::text AS cantidad, r.fecha_retorno::text AS fecha, r.observaciones, r.id_prestamo_destino
        FROM almacen_prestamo_retorno r
        JOIN almacen_prestamo_detalle pd ON pd.id = r.id_prestamo_detalle
        JOIN almacen_prestamo pr ON pr.id = pd.id_prestamo
       WHERE pr.id_obra_envio = ${idEnvio}::int ORDER BY r.id`;
    return filas.map((f) => ({
      ...f,
      destinos: destinos.filter((d) => d.id_prestamo_detalle === f.id_prestamo_detalle).map(({ id_prestamo_detalle: _omitido, ...resto }) => resto),
    }));
  }

  // --------------------------------------------------------------- escritura

  /** PECOSA (salida por CONSUMO) con lo que se queda en la obra, cargada a la subfase del paquete «Implementación de tienda». */
  async despacharSalida(idCentroCosto: number, idEnvio: number, dto: DespacharSalidaDto, user: AuthUser): Promise<PendientesEnvio> {
    const idSalida = await this.db.transaction(async (tx) => {
      const e = await this.envios.bloquear(idCentroCosto, idEnvio, tx);
      this.exigirAprobadoAbierto(e);
      const pend = await this.pendientes(idCentroCosto, idEnvio);
      const elegidas = this.elegir(pend.salida, dto.lineas, 'salida');
      const paquete = await this.envios.exigirPaquete(idCentroCosto, tx);
      if (dto.id_recibido_por) await validarTrabajador(this.sql, tx, dto.id_recibido_por, 'id_recibido_por');
      if (dto.id_solicitado_por) await validarTrabajador(this.sql, tx, dto.id_solicitado_por, 'id_solicitado_por');
      const fecha = dto.fecha ?? hoyLima();
      const doc: CreateDocumentoDto = {
        fecha,
        motivo: 'CONSUMO',
        id_almacen: dto.id_almacen,
        id_centro_costo: idCentroCosto,
        id_recibido_por: dto.id_recibido_por,
        id_solicitado_por: dto.id_solicitado_por,
        id_entregado_a: dto.id_entregado_a,
        motivo_trabajo: dto.motivo_trabajo ?? `Envío ${e.numero}: ${e.nombre}`,
        observaciones: dto.observaciones,
        lineas: elegidas.map((l) => ({
          id_producto: l.id_producto,
          cantidad: fmt(l.cantidad),
          id_ppto_detalle_categoria: paquete.id_subfase ?? undefined,
        })),
      };
      const id = await this.documentos.registrarEnTx(tx, 'SALIDA', doc, undefined, { idObraEnvio: idEnvio, idsEnvioDetalle: elegidas.map((l) => l.id_envio_detalle) });
      await registrarEvento(tx.orm.public, {
        idCentroCosto,
        tipo: 'ENVIO',
        titulo: `Envío ${e.numero}: salida de almacén`,
        detalle: `${elegidas.length} producto(s) con PECOSA`,
        usuario: user.usuario,
      });
      return id;
    });
    void idSalida;
    return this.pendientes(idCentroCosto, idEnvio);
  }

  /** Préstamo de lo que retorna (el check list): días autorizados hasta el fin vigente de la obra (RN-74). */
  async despacharPrestamo(idCentroCosto: number, idEnvio: number, dto: DespacharPrestamoDto, user: AuthUser): Promise<PendientesEnvio> {
    // El plazo se calcula antes de abrir la transacción: lee la obra completa.
    const hoy = hoyLima();
    const fechaPrestamo = dto.fecha_prestamo ?? hoy;
    const dias = await this.diasHastaFin(idCentroCosto, fechaPrestamo);
    await this.db.transaction(async (tx) => {
      const e = await this.envios.bloquear(idCentroCosto, idEnvio, tx);
      this.exigirAprobadoAbierto(e);
      const pend = await this.pendientes(idCentroCosto, idEnvio);
      const elegidas = this.elegir(pend.prestamo, dto.lineas, 'préstamo');
      const responsable = dto.id_responsable ?? (await this.residenteDe(idCentroCosto, tx));
      if (!responsable) throw new BadRequestException('Indique quién responde por lo prestado (id_responsable): la obra no tiene residente');
      await validarTrabajador(this.sql, tx, responsable, 'id_responsable');
      await this.prestamos.registrarEnTx(
        tx,
        {
          fecha_prestamo: fechaPrestamo,
          id_almacen: dto.id_almacen,
          id_centro_costo: idCentroCosto,
          id_responsable: responsable,
          documento_referencia: `ENVIO-${e.numero}`,
          dias_autorizados: dias,
          observaciones: dto.observaciones,
          lineas: elegidas.map((l) => ({ id_producto: l.id_producto, cantidad: fmt(l.cantidad) })),
        },
        idEnvio,
      );
      await registrarEvento(tx.orm.public, {
        idCentroCosto,
        tipo: 'ENVIO',
        titulo: `Envío ${e.numero}: préstamo de equipos`,
        detalle: `${elegidas.length} equipo(s) por ${dias} día(s), hasta el fin vigente de la obra`,
        usuario: user.usuario,
      });
    });
    return this.pendientes(idCentroCosto, idEnvio);
  }

  /** Ingreso del material que entrega el cliente (RN-46): entra al almacén sin costo. */
  async ingresarMaterialCliente(idCentroCosto: number, idEnvio: number, dto: IngresoClienteDto, user: AuthUser): Promise<PendientesEnvio> {
    await this.db.transaction(async (tx) => {
      const e = await this.envios.bloquear(idCentroCosto, idEnvio, tx);
      this.exigirAprobadoAbierto(e);
      if (e.origen !== 'CLIENTE') throw new ConflictException({ codigo: 'ENVIO_NO_ES_DEL_CLIENTE', message: 'Solo el material del cliente ingresa sin compra' });
      const pend = await this.pendientes(idCentroCosto, idEnvio);
      const elegidas = this.elegir(pend.ingreso, dto.lineas, 'ingreso');
      if (dto.id_recibido_por) await validarTrabajador(this.sql, tx, dto.id_recibido_por, 'id_recibido_por');
      await this.documentos.registrarEnTx(
        tx,
        'INGRESO',
        {
          fecha: dto.fecha ?? hoyLima(),
          motivo: 'INGRESO_CLIENTE',
          id_almacen: dto.id_almacen,
          id_centro_costo: idCentroCosto,
          id_recibido_por: dto.id_recibido_por,
          documento_referencia: dto.documento_referencia,
          observaciones: `Material del cliente · envío ${e.numero}`,
          lineas: elegidas.map((l) => ({ id_producto: l.id_producto, cantidad: fmt(l.cantidad), costo_unitario: '0' })),
        },
        undefined,
        { idObraEnvio: idEnvio, idsEnvioDetalle: elegidas.map((l) => l.id_envio_detalle) },
      );
      await registrarEvento(tx.orm.public, {
        idCentroCosto,
        tipo: 'ENVIO',
        titulo: `Envío ${e.numero}: ingreso del material del cliente`,
        detalle: `${elegidas.length} producto(s) sin costo`,
        usuario: user.usuario,
      });
    });
    return this.pendientes(idCentroCosto, idEnvio);
  }

  /**
   * Destino de lo prestado al terminar la obra (RN-77): vuelve al almacén, pasa a otra obra (un préstamo nuevo) o no retorna (se da de
   * baja, con motivo). Es todo o nada.
   */
  async destinar(idCentroCosto: number, idEnvio: number, items: readonly DestinoPrestamoDto[], user: AuthUser): Promise<RetornoEnvio[]> {
    if (items.length === 0) throw new BadRequestException('Indique al menos una línea');
    const ids = items.map((i) => i.id_prestamo_detalle);
    if (new Set(ids).size !== ids.length) throw new BadRequestException('Hay líneas repetidas');
    await this.db.transaction(async (tx) => {
      const q = sqlTag(this.sql);
      const e = await this.envios.bloquear(idCentroCosto, idEnvio, tx);
      if (e.anulado) throw new ConflictException('El envío está anulado');
      const ordenados = [...items];
      for (const item of ordenados) {
        const [det] = await q.rows<{ id_prestamo: number; id_producto: number; pendiente: string; id_almacen: number; fecha_prestamo: string; id_responsable: number; estado: string }>(
          { id_prestamo: I, id_producto: I, pendiente: T, id_almacen: I, fecha_prestamo: T, id_responsable: I, estado: T },
          tx,
        )`
          SELECT pr.id AS id_prestamo, pd.id_producto, (pd.cantidad - pd.cantidad_devuelta)::text AS pendiente, pr.id_almacen, pr.fecha_prestamo::text AS fecha_prestamo,
                 pr.id_responsable, pr.estado::text AS estado
            FROM almacen_prestamo_detalle pd JOIN almacen_prestamo pr ON pr.id = pd.id_prestamo
           WHERE pd.id = ${item.id_prestamo_detalle}::int AND pr.id_obra_envio = ${idEnvio}::int FOR UPDATE OF pd, pr`;
        if (!det) throw new BadRequestException(`La línea ${item.id_prestamo_detalle} no es un préstamo de este envío`);
        if (det.estado === 'ANULADO') throw new ConflictException(`El préstamo de la línea ${item.id_prestamo_detalle} está anulado`);
        const cantidad = fmt(item.cantidad);
        if (num(cantidad) > num(det.pendiente) + EPS) throw new BadRequestException(`La línea ${item.id_prestamo_detalle} solo tiene ${det.pendiente} unidades pendientes`);
        const fecha = item.fecha ?? hoyLima();
        if (fecha < det.fecha_prestamo) throw new BadRequestException('La fecha del destino no puede ser anterior a la del préstamo');

        let condicion: string = item.condicion ?? 'OPERATIVO';
        let idPrestamoDestino: number | null = null;
        let observaciones = item.motivo ?? null;
        if (item.destino === 'VOLVIO') {
          await this.ledger.liberarPrestamo(tx, det.id_producto, det.id_almacen, cantidad, condicion === 'NO_OPERATIVO' || condicion === 'DANADO');
        } else if (item.destino === 'NO_RETORNO') {
          if (!item.motivo || item.motivo.trim().length < 5) throw new BadRequestException('Lo que no retorna necesita su motivo (al menos 5 caracteres)');
          condicion = 'NO_RETORNADO';
          await this.ledger.liberarPrestamo(tx, det.id_producto, det.id_almacen, cantidad, false);
          // Sale del inventario como baja: lo perdido se descuenta y queda en el Kardex.
          await this.documentos.registrarEnTx(tx, 'SALIDA', {
            fecha,
            motivo: 'BAJA',
            id_almacen: det.id_almacen,
            id_centro_costo: idCentroCosto,
            observaciones: `No retornó del envío ${e.numero}: ${item.motivo.trim()}`,
            lineas: [{ id_producto: det.id_producto, cantidad }],
          });
        } else {
          if (!item.id_centro_costo_destino) throw new BadRequestException('Indique la obra que lo recibe (id_centro_costo_destino)');
          if (item.id_centro_costo_destino === idCentroCosto) throw new BadRequestException('La obra destino debe ser distinta de esta');
          const [dest] = await q.rows<{ id: number }>({ id: I }, tx)`SELECT id FROM "CentroCostos" WHERE id = ${item.id_centro_costo_destino}::int`;
          if (!dest) throw new BadRequestException(`El centro de costos ${item.id_centro_costo_destino} no existe`);
          const responsable = item.id_responsable_destino ?? det.id_responsable;
          if (item.id_responsable_destino) await validarTrabajador(this.sql, tx, item.id_responsable_destino, 'id_responsable_destino');
          condicion = 'OTRA_OBRA';
          observaciones = item.motivo ?? `Pasa a la obra ${item.id_centro_costo_destino}`;
          // El stock sigue prestado: se libera de esta obra y se vuelve a reservar para la siguiente.
          await this.ledger.liberarPrestamo(tx, det.id_producto, det.id_almacen, cantidad, false);
          idPrestamoDestino = await this.prestamos.registrarEnTx(tx, {
            fecha_prestamo: fecha,
            id_almacen: det.id_almacen,
            id_centro_costo: item.id_centro_costo_destino,
            id_responsable: responsable,
            documento_referencia: `ENVIO-${e.numero}`,
            dias_autorizados: item.dias_autorizados ?? DIAS_PRESTAMO_POR_DEFECTO,
            observaciones: `Viene de la obra ${idCentroCosto} (envío ${e.numero})`,
            lineas: [{ id_producto: det.id_producto, cantidad }],
          });
        }

        await q.run(tx)`
          INSERT INTO almacen_prestamo_retorno (id_prestamo_detalle, fecha_retorno, cantidad, condicion, observaciones, id_prestamo_destino)
          VALUES (${item.id_prestamo_detalle}::int, ${fecha}::date, ${cantidad}::numeric, ${condicion}, NULLIF(${observaciones ?? ''}::text, ''), NULLIF(${idPrestamoDestino ?? 0}::int, 0))`;
        await q.run(tx)`UPDATE almacen_prestamo_detalle SET cantidad_devuelta = cantidad_devuelta + ${cantidad}::numeric WHERE id = ${item.id_prestamo_detalle}::int`;
        await q.run(tx)`
          UPDATE almacen_prestamo SET estado = (CASE WHEN NOT EXISTS (
              SELECT 1 FROM almacen_prestamo_detalle WHERE id_prestamo = ${det.id_prestamo}::int AND cantidad_devuelta < cantidad
            ) THEN 'CERRADO' ELSE 'PARCIAL' END)
           WHERE id = ${det.id_prestamo}::int`;
      }
      await registrarEvento(tx.orm.public, {
        idCentroCosto,
        tipo: 'ENVIO',
        titulo: `Envío ${e.numero}: destino de lo prestado`,
        detalle: `${items.length} línea(s): ${items.map((i) => i.destino).join(', ')}`,
        usuario: user.usuario,
      });
    });
    return this.retornos(idCentroCosto, idEnvio);
  }

  // ----------------------------------------------------------------- interno

  private exigirAprobadoAbierto(e: FilaEnvio): void {
    if (e.anulado) throw new ConflictException('El envío está anulado');
    if (e.cerrado) throw new ConflictException('El envío está cerrado');
    if (!e.aprobado_en) throw new ConflictException({ codigo: 'ENVIO_SIN_APROBAR', message: 'El envío todavía no está aprobado' });
  }

  /** Cantidades pedidas contra lo pendiente; sin líneas, todo lo pendiente. */
  private elegir(
    pendientes: readonly LineaPendienteDespacho[],
    pedidas: readonly LineaDespachoDto[] | undefined,
    que: string,
  ): Array<{ id_envio_detalle: number; id_producto: number; cantidad: number }> {
    if (pendientes.length === 0) throw new ConflictException({ codigo: 'NADA_PENDIENTE', message: `No hay nada pendiente de ${que} en este envío` });
    if (!pedidas || pedidas.length === 0) {
      return pendientes.map((p) => ({ id_envio_detalle: p.id_envio_detalle, id_producto: p.id_producto, cantidad: num(p.pendiente) }));
    }
    const hay = new Map(pendientes.map((p) => [p.id_envio_detalle, p]));
    const vistas = new Set<number>();
    return pedidas.map((l) => {
      const p = hay.get(l.id_envio_detalle);
      if (!p) throw new BadRequestException(`La línea ${l.id_envio_detalle} no tiene nada pendiente de ${que}`);
      if (vistas.has(l.id_envio_detalle)) throw new BadRequestException('Hay líneas repetidas');
      vistas.add(l.id_envio_detalle);
      if (l.cantidad > num(p.pendiente) + EPS) throw new BadRequestException(`${p.codigo}: solo hay ${p.pendiente} pendientes de ${que}`);
      return { id_envio_detalle: p.id_envio_detalle, id_producto: p.id_producto, cantidad: l.cantidad };
    });
  }

  private async residenteDe(idCentroCosto: number, tx: Tx): Promise<number | null> {
    const q = sqlTag(this.sql);
    const [r] = await q.rows<{ id: number | null }>({ id: IN }, tx)`SELECT id_residente AS id FROM obra_datos_generales WHERE id_centro_costo = ${idCentroCosto}::int`;
    return r?.id ?? null;
  }

  /** Días desde la fecha del préstamo hasta el fin vigente de la obra (mínimo 1; sin fin, 30). */
  private async diasHastaFin(idCentroCosto: number, desde: string): Promise<number> {
    const fin = await finVigenteDeObra(this.db.orm.public, idCentroCosto);
    if (!fin) return DIAS_PRESTAMO_POR_DEFECTO;
    const ms = Date.parse(`${fin}T00:00:00Z`) - Date.parse(`${desde}T00:00:00Z`);
    return Math.max(1, Math.ceil(ms / 86_400_000));
  }
}
