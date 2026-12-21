import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { AuthUser } from '../../../platform/auth/jwt/auth-user.js';
import { trabajadorDelUsuario } from '../../../platform/auth/usuarios/trabajador-del-usuario.js';
import { DB, type Database } from '../../../prisma/prisma.module.js';
import { AlmacenSql, B, I, IN, T, TN, sqlTag, type Tx } from '../../almacen/shared/almacen-sql.js';
import { InventarioLedger } from '../../almacen/shared/inventario-ledger.js';
import { csv } from '../../almacen/shared/oc-saldos.js';
import { ESTADOS_APROBADOS } from '../../presupuestos/aprobacion/estados.js';
import { generarDocumentosOrigen } from '../../requerimientos/shared/generar-documentos-origen.js';
import { registrarEvento as registrarEventoFur, validarTrabajador } from '../../requerimientos/shared/requerimiento-eventos.js';
import { registrarEvento } from '../shared/control-avance/registrar-evento.js';
import { hoyLima } from '../shared/obra-shared.js';
import type {
  ActualizarEnvioDto,
  AprobarEnvioDto,
  EnvioRespuesta,
  LineaEnvioDto,
  LineaEnvioRespuesta,
  PreciosEnvioDto,
  ProgramarEnvioDto,
} from './envios.dto.js';
import { aComprar, envioAbierto, estadoEnvio, faltaPrecio, pendienteDeSalida, progresoEnvios, type EstadoEnvio, type LineaEstadoEnvio } from './shared/estado-envio.js';

const CODIGO_CATEGORIA_IMPLEMENTACION = 'IMPACT';
const num = (v: string | number | null | undefined): number => Number(v ?? 0);
const fmt = (n: number): string => String(Math.round(n * 10000) / 10000);

export interface PaqueteEnvios {
  id: number;
  nombre: string;
  id_presupuesto: number;
  id_subfase: number | null;
}

export interface FilaEnvio {
  id: number;
  id_centro_costo: number;
  numero: number;
  nombre: string;
  origen: 'EMPRESA' | 'CLIENTE';
  id_plantilla: number | null;
  fecha_programada: string;
  preparado_por: string | null;
  aprobado_por: string | null;
  aprobado_en: string | null;
  cerrado: boolean;
  motivo_cierre: string | null;
  anulado: boolean;
  motivo_anulacion: string | null;
}

export interface FilaLinea {
  id: number;
  id_producto: number;
  codigo: string;
  descripcion: string;
  unidad: string;
  id_grupo: number | null;
  grupo: string | null;
  id_categoria_grupo: number | null;
  cantidad: string;
  cantidad_almacen: string;
  retorna: boolean;
  id_proveedor: number | null;
  proveedor: string | null;
  precio: string | null;
  agregado: boolean;
  observaciones: string | null;
}

const SPEC_ENVIO = {
  id: I, id_centro_costo: I, numero: I, nombre: T, origen: T, id_plantilla: IN, fecha_programada: T, preparado_por: TN, aprobado_por: TN, aprobado_en: TN,
  cerrado: B, motivo_cierre: TN, anulado: B, motivo_anulacion: TN,
} as const;

/**
 * Envíos a la obra (plan 20, F3): la lista de materiales que Operaciones prepara, Logística valora y el jefe de proyecto aprueba; al
 * aprobar nacen, en un solo paso, un FUR aprobado y una OC por proveedor (T-D4). El estado se calcula (T-D5).
 */
@Injectable()
export class EnviosHandler {
  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly sql: AlmacenSql,
    private readonly ledger: InventarioLedger,
  ) {}

  // ---------------------------------------------------------------- lectura

  async listar(idCentroCosto: number): Promise<EnvioRespuesta[]> {
    await this.exigirObra(idCentroCosto);
    const q = sqlTag(this.sql);
    const filas = await q.rows<FilaEnvio>(SPEC_ENVIO)`
      SELECT e.id, e.id_centro_costo, e.numero, e.nombre::text AS nombre, e.origen::text AS origen, e.id_plantilla, e.fecha_programada::text AS fecha_programada,
             e.preparado_por::text AS preparado_por, e.aprobado_por::text AS aprobado_por, e.aprobado_en::text AS aprobado_en,
             (e.cerrado_en IS NOT NULL) AS cerrado, e.motivo_cierre, (e.anulado_en IS NOT NULL) AS anulado, e.motivo_anulacion
        FROM obra_envio e
       WHERE e.id_centro_costo = ${idCentroCosto}::int ORDER BY e.numero`;
    const salida: EnvioRespuesta[] = [];
    for (const f of filas) salida.push(await this.resumir(f));
    return salida;
  }

  /** «n de m» de los envíos de la empresa, para el estado «En envíos» de Procura (RN-43). */
  async progreso(idCentroCosto: number): Promise<{ total: number; atendidos: number }> {
    return progresoEnvios(await this.listar(idCentroCosto));
  }

  async obtener(idCentroCosto: number, idEnvio: number, tx?: Tx): Promise<EnvioRespuesta> {
    const f = await this.cargar(idCentroCosto, idEnvio, tx);
    const resumen = await this.resumir(f, tx, true);
    return resumen;
  }

  // -------------------------------------------------------------- escritura

  /** Programa un envío (fecha y plantilla) y copia su lista a la obra (RN-35). */
  async programar(idCentroCosto: number, dto: ProgramarEnvioDto, usuario: string): Promise<EnvioRespuesta> {
    const origen = dto.origen ?? 'EMPRESA';
    const id = await this.db.transaction(async (tx) => {
      const q = sqlTag(this.sql);
      await this.exigirObra(idCentroCosto, tx);
      // El CC se bloquea para que dos envíos simultáneos no tomen el mismo número.
      await q.rows<{ id: number }>({ id: I }, tx)`SELECT id FROM "CentroCostos" WHERE id = ${idCentroCosto}::int FOR UPDATE`;
      await this.exigirPaquete(idCentroCosto, tx);

      let plantilla: { id: number; numero_envio: number; nombre: string } | null = null;
      if (origen === 'EMPRESA') {
        plantilla = dto.id_plantilla ? await this.plantillaPorId(dto.id_plantilla, tx) : dto.numero ? await this.plantillaPara(idCentroCosto, dto.numero, tx) : null;
      } else if (dto.id_plantilla) {
        throw new BadRequestException('El material del cliente no usa plantilla');
      }
      if (plantilla) await this.exigirPlantillaCompleta(plantilla.id, tx);

      const numero = await this.numeroLibre(idCentroCosto, dto.numero ?? plantilla?.numero_envio ?? null, tx);
      const nombre = dto.nombre ?? (origen === 'CLIENTE' ? 'MATERIAL DEL CLIENTE' : (plantilla?.nombre ?? `ENVÍO ${numero}`));
      const [env] = await q.rows<{ id: number }>({ id: I }, tx)`
        INSERT INTO obra_envio (id_centro_costo, numero, nombre, origen, id_plantilla, fecha_programada, preparado_por)
        VALUES (${idCentroCosto}::int, ${numero}::int, ${nombre}::text, ${origen}::text, NULLIF(${plantilla?.id ?? 0}::int, 0), ${dto.fecha_programada}::date, ${usuario}::text)
        RETURNING id`;

      if (plantilla) {
        const lineas = await q.rows<{ id_producto: number; id_grupo: number | null; cantidad: string; retorna: boolean; id_proveedor: number | null; precio: string | null }>(
          { id_producto: I, id_grupo: IN, cantidad: T, retorna: B, id_proveedor: IN, precio: TN },
          tx,
        )`
          SELECT id_producto, id_grupo, cantidad::text AS cantidad, retorna, id_proveedor, precio::text AS precio
            FROM plantilla_fur_detalle WHERE id_plantilla = ${plantilla.id}::int ORDER BY orden, id`;
        const stock = await this.stockDe(lineas.map((l) => l.id_producto), tx);
        for (const l of lineas) {
          const cantidad = num(l.cantidad);
          const delStock = l.retorna ? cantidad : Math.min(cantidad, Math.max(0, num(stock.get(l.id_producto))));
          await q.run(tx)`
            INSERT INTO obra_envio_detalle (id_envio, id_producto, id_grupo, cantidad, cantidad_almacen, retorna, id_proveedor, precio)
            VALUES (${env.id}::int, ${l.id_producto}::int, NULLIF(${l.id_grupo ?? 0}::int, 0), ${l.cantidad}::numeric, ${fmt(delStock)}::numeric, ${l.retorna}::boolean,
                    NULLIF(${l.id_proveedor ?? 0}::int, 0), CASE WHEN ${l.precio !== null}::boolean THEN ${l.precio ?? '0'}::numeric END)`;
        }
      }
      await registrarEvento(tx.orm.public, {
        idCentroCosto,
        tipo: 'ENVIO',
        titulo: `Envío ${numero} programado`,
        detalle: `${nombre} · para el ${dto.fecha_programada}${plantilla ? ` · plantilla ${plantilla.nombre}` : ''}`,
        usuario,
      });
      return env.id;
    });
    return this.obtener(idCentroCosto, id);
  }

  /** Cantidades, productos agregados y lo que se quita, hasta aprobar (RN-38, T-D10). */
  async actualizar(idCentroCosto: number, idEnvio: number, dto: ActualizarEnvioDto, usuario: string): Promise<EnvioRespuesta> {
    await this.db.transaction(async (tx) => {
      const q = sqlTag(this.sql);
      const e = await this.bloquear(idCentroCosto, idEnvio, tx);
      this.exigirEditable(e);
      if (dto.nombre !== undefined || dto.fecha_programada !== undefined) {
        await q.run(tx)`
          UPDATE obra_envio SET nombre = COALESCE(NULLIF(${dto.nombre ?? ''}::text, ''), nombre),
                 fecha_programada = CASE WHEN ${dto.fecha_programada !== undefined}::boolean THEN ${dto.fecha_programada ?? e.fecha_programada}::date ELSE fecha_programada END
           WHERE id = ${idEnvio}::int`;
      }
      if (dto.lineas) await this.reemplazarLineas(tx, e, dto.lineas);
      await q.run(tx)`UPDATE obra_envio SET preparado_por = ${usuario}::text, updated_at = now() WHERE id = ${idEnvio}::int`;
    });
    return this.obtener(idCentroCosto, idEnvio);
  }

  /** Proveedor y precio de lo que se compra: lo fija Logística (T-D10). */
  async precios(idCentroCosto: number, idEnvio: number, dto: PreciosEnvioDto): Promise<EnvioRespuesta> {
    await this.db.transaction(async (tx) => {
      const q = sqlTag(this.sql);
      const e = await this.bloquear(idCentroCosto, idEnvio, tx);
      this.exigirEditable(e);
      const ids = dto.lineas.map((l) => l.id_producto);
      if (new Set(ids).size !== ids.length) throw new BadRequestException('Hay productos repetidos en los precios');
      await this.validarProveedores(tx, dto.lineas.flatMap((l) => (l.id_proveedor ? [l.id_proveedor] : [])));
      for (const l of dto.lineas) {
        const n = await q.run(tx)`
          UPDATE obra_envio_detalle SET
                 id_proveedor = CASE WHEN ${l.id_proveedor !== undefined}::boolean THEN NULLIF(${l.id_proveedor ?? 0}::int, 0) ELSE id_proveedor END,
                 precio = CASE WHEN ${l.precio !== undefined}::boolean THEN (CASE WHEN ${l.precio !== null && l.precio !== undefined}::boolean THEN ${l.precio ?? 0}::numeric END) ELSE precio END
           WHERE id_envio = ${idEnvio}::int AND id_producto = ${l.id_producto}::int`;
        if (n === 0) throw new BadRequestException(`El producto ${l.id_producto} no está en el envío`);
      }
      await q.run(tx)`UPDATE obra_envio SET updated_at = now() WHERE id = ${idEnvio}::int`;
    });
    return this.obtener(idCentroCosto, idEnvio);
  }

  /** Aprueba las cantidades y genera, en una transacción, un FUR aprobado y una OC por proveedor (T-D4). */
  async aprobar(idCentroCosto: number, idEnvio: number, dto: AprobarEnvioDto, user: AuthUser): Promise<EnvioRespuesta> {
    await this.db.transaction(async (tx) => {
      const q = sqlTag(this.sql);
      const e = await this.bloquear(idCentroCosto, idEnvio, tx);
      this.exigirEditable(e);
      const lineas = await this.lineasDe(tx, idEnvio);
      if (lineas.length === 0) throw new BadRequestException('El envío no tiene productos');
      if (e.preparado_por !== null && e.preparado_por === user.id) {
        throw new ConflictException({ codigo: 'APROBADOR_ES_PREPARADOR', message: 'Quien preparó el envío no puede aprobarlo' });
      }
      const idTrabajador = dto.id_aprobador ?? (await trabajadorDelUsuario(tx.orm.public, user.id, user.usuario));
      if (dto.id_aprobador) await validarTrabajador(this.sql, tx, dto.id_aprobador, 'id_aprobador');

      if (e.origen === 'CLIENTE') {
        // Material del cliente (RN-46): no se compra ni cuesta; al aprobar solo queda pendiente su ingreso y su salida.
        await q.run(tx)`
          UPDATE obra_envio SET aprobado_en = now(), aprobado_por = ${user.usuario}::text, id_aprobador = ${idTrabajador}::int, updated_at = now()
           WHERE id = ${idEnvio}::int`;
        await registrarEvento(tx.orm.public, {
          idCentroCosto,
          tipo: 'ENVIO',
          titulo: `Envío ${e.numero} aprobado`,
          detalle: `${e.nombre} · material del cliente, sin costo`,
          usuario: user.usuario,
        });
        return;
      }
      // Lo que se compra necesita proveedor y precio (RN-39).
      const sinPrecio = lineas.filter((l) => faltaPrecio(this.paraEstado(l, 0, 0)));
      if (sinPrecio.length > 0) {
        throw new ConflictException({
          codigo: 'ENVIO_SIN_PRECIO',
          message: `A estos productos les falta proveedor o precio: ${sinPrecio.map((l) => l.codigo).join(', ')}`,
        });
      }
      // Lo que sale del stock debe existir.
      const stock = await this.stockDe(lineas.map((l) => l.id_producto), tx);
      const faltaStock = lineas.filter((l) => num(l.cantidad_almacen) > num(stock.get(l.id_producto)) + 1e-9);
      if (faltaStock.length > 0) {
        throw new ConflictException({
          codigo: 'STOCK_INSUFICIENTE',
          message: `No hay stock para sacar de almacén: ${faltaStock.map((l) => `${l.codigo} (pide ${l.cantidad_almacen}, hay ${stock.get(l.id_producto) ?? '0'})`).join('; ')}`,
        });
      }

      const paquete = await this.exigirPaquete(idCentroCosto, tx);
      await this.exigirMeta(tx, e, paquete, lineas, dto.motivo_sobre_meta);

      const aComprarPorProveedor = new Map<number, FilaLinea[]>();
      for (const l of lineas) {
        if (aComprar({ cantidad: num(l.cantidad), cantidadAlmacen: num(l.cantidad_almacen) }) <= 1e-9) continue;
        const idProv = l.id_proveedor as number;
        aComprarPorProveedor.set(idProv, [...(aComprarPorProveedor.get(idProv) ?? []), l]);
      }
      if (aComprarPorProveedor.size > 0 && paquete.id_subfase === null) {
        throw new ConflictException({ codigo: 'ENVIO_SIN_SUBFASE', message: 'El paquete «Implementación de tienda» no tiene ítems: no hay subfase a la que cargar la compra' });
      }
      for (const [idProveedor, grupo] of aComprarPorProveedor) {
        await this.crearFur(tx, e, paquete, idTrabajador, idProveedor, grupo);
      }

      await q.run(tx)`
        UPDATE obra_envio SET aprobado_en = now(), aprobado_por = ${user.usuario}::text, id_aprobador = ${idTrabajador}::int,
               motivo_sobre_meta = NULLIF(${dto.motivo_sobre_meta ?? ''}::text, ''), updated_at = now()
         WHERE id = ${idEnvio}::int`;
      await registrarEvento(tx.orm.public, {
        idCentroCosto,
        tipo: 'ENVIO',
        titulo: `Envío ${e.numero} aprobado`,
        detalle: `${e.nombre} · ${aComprarPorProveedor.size} proveedor(es) a comprar`,
        usuario: user.usuario,
      });
    });
    return this.obtener(idCentroCosto, idEnvio);
  }

  /** Cierra un envío con faltantes, con motivo (RN-42). Solo después de aprobar. */
  async cerrar(idCentroCosto: number, idEnvio: number, motivo: string, usuario: string): Promise<EnvioRespuesta> {
    await this.db.transaction(async (tx) => {
      const q = sqlTag(this.sql);
      const e = await this.bloquear(idCentroCosto, idEnvio, tx);
      if (e.anulado) throw new ConflictException('El envío está anulado');
      if (e.cerrado) throw new ConflictException('El envío ya está cerrado');
      if (!e.aprobado_en) throw new ConflictException('Solo se cierra un envío aprobado; antes de aprobar, anúlelo');
      await q.run(tx)`UPDATE obra_envio SET cerrado_en = now(), cerrado_por = ${usuario}::text, motivo_cierre = ${motivo}::text, updated_at = now() WHERE id = ${idEnvio}::int`;
      await registrarEvento(tx.orm.public, { idCentroCosto, tipo: 'ENVIO', titulo: `Envío ${e.numero} cerrado`, detalle: motivo, severidad: 'warn', usuario });
    });
    return this.obtener(idCentroCosto, idEnvio);
  }

  /** Anula un envío sin aprobar (RN-33). Con órdenes generadas hay que anularlas primero por su pantalla. */
  async anular(idCentroCosto: number, idEnvio: number, motivo: string, usuario: string): Promise<EnvioRespuesta> {
    await this.db.transaction(async (tx) => {
      const q = sqlTag(this.sql);
      const e = await this.bloquear(idCentroCosto, idEnvio, tx);
      if (e.anulado) throw new ConflictException('El envío ya está anulado');
      if (e.aprobado_en) {
        throw new ConflictException({ codigo: 'ENVIO_YA_APROBADO', message: 'El envío ya está aprobado: ciérrelo con motivo, o anule sus órdenes y FUR desde Documentos' });
      }
      await q.run(tx)`UPDATE obra_envio SET anulado_en = now(), anulado_por = ${usuario}::text, motivo_anulacion = ${motivo}::text, updated_at = now() WHERE id = ${idEnvio}::int`;
      await registrarEvento(tx.orm.public, { idCentroCosto, tipo: 'ENVIO', titulo: `Envío ${e.numero} anulado`, detalle: motivo, severidad: 'warn', usuario });
    });
    return this.obtener(idCentroCosto, idEnvio);
  }

  // ------------------------------------------------------------------ interno

  private async crearFur(tx: Tx, e: FilaEnvio, paquete: PaqueteEnvios, idTrabajador: number, idProveedor: number, lineas: FilaLinea[]): Promise<void> {
    const q = sqlTag(this.sql);
    const hoy = hoyLima();
    const numero = await this.ledger.siguienteNumero(tx, 'FUR');
    const justificacion = `Envío ${e.numero} a obra: ${e.nombre}`;
    const [fur] = await q.rows<{ id: number }>({ id: I }, tx)`
      INSERT INTO requerimiento (numero, fecha, id_centro_costo, id_solicitante, justificacion, estado, id_aprobador, fecha_aprobacion, tipo,
                                 comentario_adjudicacion, id_ppto_principal, origen, id_ppto_paquete, id_obra_envio)
      VALUES (${numero}::text, ${hoy}::date, ${e.id_centro_costo}::int, ${idTrabajador}::int, ${justificacion}::text, 'APROBADO', ${idTrabajador}::int, now(), 'COMPRA',
              ${`Generado al aprobar el envío ${e.numero}`}::text, ${paquete.id_presupuesto}::int, 'ENVIO_OBRA', ${paquete.id}::int, ${e.id}::int)
      RETURNING id`;
    const comentario = `Generado al aprobar el envío ${e.numero}`;
    await registrarEventoFur(this.sql, tx, fur.id, 'CREAR', null, 'BORRADOR', idTrabajador, comentario);
    await registrarEventoFur(this.sql, tx, fur.id, 'APROBAR', 'BORRADOR', 'APROBADO', idTrabajador, comentario);

    const numeroCot = await this.ledger.siguienteNumeroAnual(tx, 'COT');
    const [cot] = await q.rows<{ id: number }>({ id: I }, tx)`
      INSERT INTO cotizacion (numero, id_requerimiento, id_proveedor, fecha, referencia, moneda_id, moneda_simbolo, incluye_igv, afecto_igv, forma_pago, dias_credito)
      VALUES (${numeroCot}::text, ${fur.id}::int, ${idProveedor}::int, ${hoy}::date, ${`Envío ${e.numero}`}::text, 'PEN', 'S/', false, true, 'CONTADO', 0)
      RETURNING id`;

    for (const l of lineas) {
      const cantidad = fmt(aComprar({ cantidad: num(l.cantidad), cantidadAlmacen: num(l.cantidad_almacen) }));
      const [det] = await q.rows<{ id: number }>({ id: I }, tx)`
        INSERT INTO requerimiento_detalle (id_requerimiento, id_producto, cantidad, cantidad_aprobada, precio_referencial, id_ppto_detalle_categoria)
        VALUES (${fur.id}::int, ${l.id_producto}::int, ${cantidad}::numeric, ${cantidad}::numeric, ${l.precio ?? '0'}::numeric, ${paquete.id_subfase ?? 0}::int)
        RETURNING id`;
      await q.run(tx)`
        INSERT INTO cotizacion_detalle (id_cotizacion, id_requerimiento_detalle, cotiza, cantidad, precio_unitario)
        VALUES (${cot.id}::int, ${det.id}::int, true, ${cantidad}::numeric, ${l.precio ?? '0'}::numeric)`;
    }
    await q.run(tx)`UPDATE requerimiento SET id_cotizacion_ganadora = ${cot.id}::int WHERE id = ${fur.id}::int`;
    await generarDocumentosOrigen(this.sql, this.ledger, tx, fur.id, cot.id);
  }

  /** RN-44: lo que cuestan los envíos no debe pasar del Meta del paquete sin un motivo. */
  private async exigirMeta(tx: Tx, e: FilaEnvio, paquete: PaqueteEnvios, lineas: FilaLinea[], motivo?: string): Promise<void> {
    const q = sqlTag(this.sql);
    const [meta] = await q.rows<{ meta: string }>({ meta: T }, tx)`
      SELECT COALESCE(SUM("CostoTotalMeta"), 0)::text AS meta FROM "ppto_DetalleItems" WHERE id_paquete = ${paquete.id}::int`;
    const [previo] = await q.rows<{ costo: string }>({ costo: T }, tx)`
      SELECT COALESCE(SUM(d.cantidad * COALESCE(d.precio, 0)), 0)::text AS costo
        FROM obra_envio_detalle d JOIN obra_envio x ON x.id = d.id_envio
       WHERE x.id_centro_costo = ${e.id_centro_costo}::int AND x.id <> ${e.id}::int AND x.origen = 'EMPRESA'
         AND x.aprobado_en IS NOT NULL AND x.anulado_en IS NULL`;
    const nuevo = e.origen === 'CLIENTE' ? 0 : lineas.reduce((a, l) => a + num(l.cantidad) * num(l.precio), 0);
    const total = num(previo?.costo) + nuevo;
    if (num(meta?.meta) > 0 && total > num(meta?.meta) + 0.005 && !motivo) {
      throw new ConflictException({
        codigo: 'ENVIO_SOBRE_META',
        message: `Los envíos costarían ${fmt(total)} y el Meta del paquete es ${fmt(num(meta?.meta))}: indique el motivo (motivo_sobre_meta)`,
      });
    }
  }

  private async reemplazarLineas(tx: Tx, e: FilaEnvio, lineas: readonly LineaEnvioDto[]): Promise<void> {
    const q = sqlTag(this.sql);
    const ids = lineas.map((l) => l.id_producto);
    if (new Set(ids).size !== ids.length) throw new BadRequestException('Hay productos repetidos en el envío');
    if (ids.length > 0) {
      const prods = await q.rows<{ id: number; estado: boolean }>({ id: I, estado: B }, tx)`
        SELECT id, estado FROM producto WHERE id = ANY(string_to_array(${csv(ids)}::text, ',')::int[])`;
      const hay = new Map(prods.map((p) => [p.id, p]));
      for (const id of ids) {
        const p = hay.get(id);
        if (!p) throw new BadRequestException(`El producto ${id} no existe`);
        if (!p.estado) throw new BadRequestException(`El producto ${id} está inactivo`);
      }
    }
    const grupos = [...new Set(lineas.flatMap((l) => (l.id_grupo ? [l.id_grupo] : [])))];
    if (grupos.length > 0) {
      const g = await q.rows<{ id: number }>({ id: I }, tx)`SELECT id FROM grupo_envio WHERE id = ANY(string_to_array(${csv(grupos)}::text, ',')::int[])`;
      const hay = new Set(g.map((x) => x.id));
      const falta = grupos.find((x) => !hay.has(x));
      if (falta !== undefined) throw new BadRequestException(`El grupo ${falta} no existe`);
    }
    for (const l of lineas) {
      if (l.cantidad_almacen !== undefined && l.cantidad_almacen > l.cantidad + 1e-9) {
        throw new BadRequestException(`Lo que sale del almacén (${l.cantidad_almacen}) no puede superar la cantidad (${l.cantidad}) del producto ${l.id_producto}`);
      }
    }

    const previas = await q.rows<{ id_producto: number; id_proveedor: number | null; precio: string | null; agregado: boolean; retorna: boolean }>(
      { id_producto: I, id_proveedor: IN, precio: TN, agregado: B, retorna: B },
      tx,
    )`SELECT id_producto, id_proveedor, precio::text AS precio, agregado, retorna FROM obra_envio_detalle WHERE id_envio = ${e.id}::int`;
    const previa = new Map(previas.map((p) => [p.id_producto, p]));
    // Lo que ya salió o se compró de un producto no se puede quitar.
    const quitados = previas.filter((p) => !ids.includes(p.id_producto)).map((p) => p.id_producto);
    if (quitados.length > 0 && e.aprobado_en) throw new ConflictException({ codigo: 'ENVIO_YA_APROBADO', message: 'El envío ya está aprobado' });

    const stock = await this.stockDe(ids, tx);
    await q.run(tx)`DELETE FROM obra_envio_detalle WHERE id_envio = ${e.id}::int`;
    for (const l of lineas) {
      const p = previa.get(l.id_producto);
      const retorna = e.origen === 'CLIENTE' ? false : (l.retorna ?? p?.retorna ?? false);
      const delStock = e.origen === 'CLIENTE' ? 0 : retorna ? l.cantidad : (l.cantidad_almacen ?? Math.min(l.cantidad, Math.max(0, num(stock.get(l.id_producto)))));
      await q.run(tx)`
        INSERT INTO obra_envio_detalle (id_envio, id_producto, id_grupo, cantidad, cantidad_almacen, retorna, id_proveedor, precio, agregado, observaciones)
        VALUES (${e.id}::int, ${l.id_producto}::int, NULLIF(${l.id_grupo ?? 0}::int, 0), ${l.cantidad}::numeric, ${fmt(delStock)}::numeric, ${retorna}::boolean,
                NULLIF(${p?.id_proveedor ?? 0}::int, 0), CASE WHEN ${p?.precio != null}::boolean THEN ${p?.precio ?? '0'}::numeric END,
                ${p === undefined && e.id_plantilla !== null}::boolean OR COALESCE(${p?.agregado ?? false}::boolean, false), NULLIF(${l.observaciones ?? ''}::text, ''))`;
    }
  }

  private paraEstado(l: FilaLinea, recibida: number, despachada: number, cliente = false): LineaEstadoEnvio {
    // El material del cliente no se compra ni lleva precio (RN-46): «recibida» es lo que el cliente ya entregó al almacén.
    if (cliente) return { cantidad: num(l.cantidad), cantidadAlmacen: 0, idProveedor: 0, precio: 0, recibida, despachada };
    return {
      cantidad: num(l.cantidad),
      cantidadAlmacen: num(l.cantidad_almacen),
      idProveedor: l.id_proveedor,
      precio: l.precio === null ? null : num(l.precio),
      recibida,
      despachada,
    };
  }

  /** Cabecera con su estado calculado y, con `completo`, líneas, documentos y avisos. */
  private async resumir(f: FilaEnvio, tx?: Tx, completo = false): Promise<EnvioRespuesta> {
    const lineas = await this.lineasDe(tx, f.id);
    const { recibida, despachada } = await this.movimientos(tx, f.id, lineas, f.origen);
    const paraEstado = lineas.map((l) => this.paraEstado(l, recibida.get(l.id) ?? 0, despachada.get(l.id) ?? 0, f.origen === 'CLIENTE'));
    const estado = estadoEnvio({ anulado: f.anulado, cerrado: f.cerrado, aprobado: f.aprobado_en !== null, lineas: paraEstado });
    const monto = f.origen === 'CLIENTE' ? 0 : lineas.reduce((a, l) => a + aComprar({ cantidad: num(l.cantidad), cantidadAlmacen: num(l.cantidad_almacen) }) * num(l.precio), 0);
    const base: EnvioRespuesta = {
      id: f.id,
      id_centro_costo: f.id_centro_costo,
      numero: f.numero,
      nombre: f.nombre,
      origen: f.origen,
      id_plantilla: f.id_plantilla,
      fecha_programada: f.fecha_programada,
      estado,
      total_lineas: lineas.length,
      monto_a_comprar: fmt(monto),
      preparado_por: f.preparado_por,
      aprobado_por: f.aprobado_por,
      aprobado_en: f.aprobado_en,
      motivo_cierre: f.motivo_cierre,
      motivo_anulacion: f.motivo_anulacion,
    };
    if (!completo) return base;

    const q = sqlTag(this.sql);
    const stock = await this.stockDe(lineas.map((l) => l.id_producto), tx);
    const avisos = await this.avisosPorGrupo(f.id_centro_costo, lineas, tx);
    const detalle: LineaEnvioRespuesta[] = lineas.map((l, i) => ({
      id: l.id,
      id_producto: l.id_producto,
      codigo: l.codigo,
      descripcion: l.descripcion,
      unidad: l.unidad,
      id_grupo: l.id_grupo,
      grupo: l.grupo,
      cantidad: l.cantidad,
      cantidad_almacen: l.cantidad_almacen,
      a_comprar: fmt(aComprar(paraEstado[i])),
      retorna: l.retorna,
      id_proveedor: l.id_proveedor,
      proveedor: l.proveedor,
      precio: l.precio,
      agregado: l.agregado,
      observaciones: l.observaciones,
      stock_disponible: stock.get(l.id_producto) ?? '0',
      recibida: fmt(recibida.get(l.id) ?? 0),
      despachada: fmt(despachada.get(l.id) ?? 0),
      pendiente_de_salida: fmt(pendienteDeSalida(paraEstado[i])),
      aviso_paquete: l.id_categoria_grupo !== null ? (avisos.get(l.id_categoria_grupo) ?? null) : null,
    }));
    const fur = await q.rows<{ id: number; numero: string; id_proveedor: number | null }>({ id: I, numero: T, id_proveedor: IN }, tx)`
      SELECT r.id, r.numero::text AS numero, (SELECT c.id_proveedor FROM cotizacion c WHERE c.id = r.id_cotizacion_ganadora) AS id_proveedor
        FROM requerimiento r WHERE r.id_obra_envio = ${f.id}::int ORDER BY r.id`;
    const docs = await q.rows<{ id: number; numero: string; clase: string; estado: string; id_proveedor: number | null }>(
      { id: I, numero: T, clase: T, estado: T, id_proveedor: IN },
      tx,
    )`
      SELECT o.id, COALESCE(NULLIF(o.numero_documento, ''), NULLIF(o.numero_oc, ''), '')::text AS numero, o.clase_documento::text AS clase, o.estado::text AS estado, o.id_anexo AS id_proveedor
        FROM "documentosOrigen" o JOIN requerimiento r ON r.id = o.id_requerimiento WHERE r.id_obra_envio = ${f.id}::int ORDER BY o.id`;
    return { ...base, lineas: detalle, requerimientos: fur, documentos: docs };
  }

  async lineasDe(tx: Tx | undefined, idEnvio: number): Promise<FilaLinea[]> {
    const q = sqlTag(this.sql);
    return await q.rows<FilaLinea>(
      {
        id: I, id_producto: I, codigo: T, descripcion: T, unidad: T, id_grupo: IN, grupo: TN, id_categoria_grupo: IN, cantidad: T, cantidad_almacen: T, retorna: B,
        id_proveedor: IN, proveedor: TN, precio: TN, agregado: B, observaciones: TN,
      },
      tx,
    )`
      SELECT d.id, d.id_producto, p.codigo::text AS codigo, p.descripcion::text AS descripcion, COALESCE(u.simbolo, u.codigo)::text AS unidad,
             d.id_grupo, g.nombre::text AS grupo, g.id_categoria AS id_categoria_grupo, d.cantidad::text AS cantidad, d.cantidad_almacen::text AS cantidad_almacen, d.retorna,
             d.id_proveedor, COALESCE(pv."NombreComercial", pv."Anexo")::text AS proveedor, d.precio::text AS precio, d.agregado, d.observaciones
        FROM obra_envio_detalle d
        JOIN producto p ON p.id = d.id_producto
        JOIN unidad_medida u ON u.id = p.id_unidad_medida
        LEFT JOIN grupo_envio g ON g.id = d.id_grupo
        LEFT JOIN anexos pv ON pv.id = d.id_proveedor
       WHERE d.id_envio = ${idEnvio}::int ORDER BY g.orden NULLS LAST, d.id`;
  }

  /** Lo recibido (de las OC del envío) y lo despachado (salidas ligadas a la línea y préstamos del envío). */
  private async movimientos(
    tx: Tx | undefined,
    idEnvio: number,
    lineas: readonly FilaLinea[],
    origen: 'EMPRESA' | 'CLIENTE' = 'EMPRESA',
  ): Promise<{ recibida: Map<number, number>; despachada: Map<number, number> }> {
    const q = sqlTag(this.sql);
    if (origen === 'CLIENTE') {
      const ingresos = await q.rows<{ id: number; cantidad: string }>({ id: I, cantidad: T }, tx)`
        SELECT dd.id_envio_detalle AS id, SUM(dd.cantidad)::text AS cantidad
          FROM almacen_documento_detalle dd JOIN almacen_documento a ON a.id = dd.id_documento
         WHERE dd.id_envio_detalle IN (SELECT id FROM obra_envio_detalle WHERE id_envio = ${idEnvio}::int)
           AND a.estado = 'REGISTRADO' AND a.naturaleza = 'INGRESO'
         GROUP BY dd.id_envio_detalle`;
      const salidas = await q.rows<{ id: number; cantidad: string }>({ id: I, cantidad: T }, tx)`
        SELECT dd.id_envio_detalle AS id, SUM(dd.cantidad)::text AS cantidad
          FROM almacen_documento_detalle dd JOIN almacen_documento a ON a.id = dd.id_documento
         WHERE dd.id_envio_detalle IN (SELECT id FROM obra_envio_detalle WHERE id_envio = ${idEnvio}::int)
           AND a.estado = 'REGISTRADO' AND a.naturaleza = 'SALIDA'
         GROUP BY dd.id_envio_detalle`;
      const ing = new Map(ingresos.map((r) => [r.id, num(r.cantidad)]));
      const sal = new Map(salidas.map((r) => [r.id, num(r.cantidad)]));
      return {
        recibida: new Map(lineas.map((l) => [l.id, ing.get(l.id) ?? 0])),
        despachada: new Map(lineas.map((l) => [l.id, sal.get(l.id) ?? 0])),
      };
    }
    const recibidoPorProducto = await q.rows<{ id_producto: number; cantidad: string }>({ id_producto: I, cantidad: T }, tx)`
      SELECT dd.id_producto, SUM(dd.cantidad)::text AS cantidad
        FROM almacen_documento_detalle dd
        JOIN almacen_documento a ON a.id = dd.id_documento
        JOIN "ordenCompraDetalle" l ON l.id = dd.id_orden_compra_detalle
        JOIN "documentosOrigen" o ON o.id = l.id_orden_compra
        JOIN requerimiento r ON r.id = o.id_requerimiento
       WHERE r.id_obra_envio = ${idEnvio}::int AND a.estado = 'REGISTRADO' AND a.naturaleza = 'INGRESO' AND a.motivo = 'COMPRA'
       GROUP BY dd.id_producto`;
    const salidas = await q.rows<{ id: number; cantidad: string }>({ id: I, cantidad: T }, tx)`
      SELECT dd.id_envio_detalle AS id, SUM(dd.cantidad)::text AS cantidad
        FROM almacen_documento_detalle dd JOIN almacen_documento a ON a.id = dd.id_documento
       WHERE dd.id_envio_detalle IN (SELECT id FROM obra_envio_detalle WHERE id_envio = ${idEnvio}::int)
         AND a.estado = 'REGISTRADO' AND a.naturaleza = 'SALIDA'
       GROUP BY dd.id_envio_detalle`;
    const prestados = await q.rows<{ id_producto: number; cantidad: string }>({ id_producto: I, cantidad: T }, tx)`
      SELECT pd.id_producto, SUM(pd.cantidad)::text AS cantidad
        FROM almacen_prestamo_detalle pd JOIN almacen_prestamo p ON p.id = pd.id_prestamo
       WHERE p.id_obra_envio = ${idEnvio}::int AND p.estado <> 'ANULADO'
       GROUP BY pd.id_producto`;
    const recibidoProd = new Map(recibidoPorProducto.map((r) => [r.id_producto, num(r.cantidad)]));
    const salidaLinea = new Map(salidas.map((r) => [r.id, num(r.cantidad)]));
    const prestadoProd = new Map(prestados.map((r) => [r.id_producto, num(r.cantidad)]));
    const recibida = new Map<number, number>();
    const despachada = new Map<number, number>();
    for (const l of lineas) {
      recibida.set(l.id, recibidoProd.get(l.id_producto) ?? 0);
      despachada.set(l.id, l.retorna ? (prestadoProd.get(l.id_producto) ?? 0) : (salidaLinea.get(l.id) ?? 0));
    }
    return { recibida, despachada };
  }

  /** RN-45: por categoría de grupo, el paquete vigente de la obra que ya tiene órdenes. */
  private async avisosPorGrupo(idCentroCosto: number, lineas: readonly FilaLinea[], tx?: Tx): Promise<Map<number, { id: number; nombre: string }>> {
    const cats = [...new Set(lineas.flatMap((l) => (l.id_categoria_grupo !== null ? [l.id_categoria_grupo] : [])))];
    const mapa = new Map<number, { id: number; nombre: string }>();
    if (cats.length === 0) return mapa;
    const q = sqlTag(this.sql);
    const filas = await q.rows<{ id: number; nombre: string; id_categoria: number }>({ id: I, nombre: T, id_categoria: I }, tx)`
      SELECT pq.id, pq.nombre::text AS nombre, pq.id_categoria
        FROM ppto_paquete pq JOIN "ppto_Principal" p ON p.id = pq.id_presupuesto
       WHERE p.id_centro_costo = ${idCentroCosto}::int AND p.estado_ppto::text = ANY(string_to_array(${ESTADOS_APROBADOS.join(',')}::text, ','))
         AND pq.id_categoria = ANY(string_to_array(${csv(cats)}::text, ',')::int[]) AND pq.modalidad::text = 'COTIZA'
         AND NOT EXISTS (SELECT 1 FROM ppto_paquete h WHERE h.id_paquete_origen = pq.id)
         AND EXISTS (SELECT 1 FROM "documentosOrigen" o WHERE o.id_ppto_paquete = pq.id AND o.estado::text <> 'ANULADO')`;
    for (const f of filas) mapa.set(f.id_categoria, { id: f.id, nombre: f.nombre });
    return mapa;
  }

  private async stockDe(ids: readonly number[], tx?: Tx): Promise<Map<number, string>> {
    if (ids.length === 0) return new Map();
    const q = sqlTag(this.sql);
    const filas = await q.rows<{ id_producto: number; disponible: string }>({ id_producto: I, disponible: T }, tx)`
      SELECT id_producto, SUM(cantidad - cantidad_prestada - cantidad_no_operativa)::text AS disponible
        FROM stock_almacen WHERE id_producto = ANY(string_to_array(${csv([...ids])}::text, ',')::int[]) GROUP BY id_producto`;
    return new Map(filas.map((f) => [f.id_producto, f.disponible]));
  }

  async cargar(idCentroCosto: number, idEnvio: number, tx?: Tx): Promise<FilaEnvio> {
    const q = sqlTag(this.sql);
    const [f] = await q.rows<FilaEnvio>(SPEC_ENVIO, tx)`
      SELECT e.id, e.id_centro_costo, e.numero, e.nombre::text AS nombre, e.origen::text AS origen, e.id_plantilla, e.fecha_programada::text AS fecha_programada,
             e.preparado_por::text AS preparado_por, e.aprobado_por::text AS aprobado_por, e.aprobado_en::text AS aprobado_en,
             (e.cerrado_en IS NOT NULL) AS cerrado, e.motivo_cierre, (e.anulado_en IS NOT NULL) AS anulado, e.motivo_anulacion
        FROM obra_envio e
       WHERE e.id = ${idEnvio}::int AND e.id_centro_costo = ${idCentroCosto}::int`;
    if (!f) throw new NotFoundException(`Envío ${idEnvio} no encontrado en el centro de costos ${idCentroCosto}`);
    return f;
  }

  async bloquear(idCentroCosto: number, idEnvio: number, tx: Tx): Promise<FilaEnvio> {
    const q = sqlTag(this.sql);
    const [b] = await q.rows<{ id: number }>({ id: I }, tx)`SELECT id FROM obra_envio WHERE id = ${idEnvio}::int AND id_centro_costo = ${idCentroCosto}::int FOR UPDATE`;
    if (!b) throw new NotFoundException(`Envío ${idEnvio} no encontrado en el centro de costos ${idCentroCosto}`);
    return this.cargar(idCentroCosto, idEnvio, tx);
  }

  private exigirEditable(e: FilaEnvio): void {
    if (e.anulado) throw new ConflictException('El envío está anulado');
    if (e.cerrado) throw new ConflictException('El envío está cerrado');
    if (e.aprobado_en) throw new ConflictException({ codigo: 'ENVIO_YA_APROBADO', message: 'El envío ya está aprobado: no se pueden cambiar cantidades, precios ni proveedores' });
  }

  private async exigirObra(idCentroCosto: number, tx?: Tx): Promise<void> {
    const q = sqlTag(this.sql);
    const [cc] = await q.rows<{ id: number }>({ id: I }, tx)`SELECT id FROM "CentroCostos" WHERE id = ${idCentroCosto}::int`;
    if (!cc) throw new NotFoundException(`Centro de costos ${idCentroCosto} no encontrado`);
  }

  /** RN-72: el paquete «Implementación de tienda» del presupuesto aprobado, con la subfase a la que se carga lo comprado. */
  async exigirPaquete(idCentroCosto: number, tx?: Tx): Promise<PaqueteEnvios> {
    const q = sqlTag(this.sql);
    const [p] = await q.rows<PaqueteEnvios>({ id: I, nombre: T, id_presupuesto: I, id_subfase: IN }, tx)`
      SELECT pq.id, pq.nombre::text AS nombre, pq.id_presupuesto,
             (SELECT i.id_detalle_categoria FROM "ppto_DetalleItems" i WHERE i.id_paquete = pq.id ORDER BY i."Orden", i.id LIMIT 1) AS id_subfase
        FROM ppto_paquete pq
        JOIN "ppto_Principal" p ON p.id = pq.id_presupuesto
        JOIN categoria c ON c.id = pq.id_categoria
       WHERE p.id_centro_costo = ${idCentroCosto}::int AND p.estado_ppto::text = ANY(string_to_array(${ESTADOS_APROBADOS.join(',')}::text, ','))
         AND c.codigo = ${CODIGO_CATEGORIA_IMPLEMENTACION}::text
         AND NOT EXISTS (SELECT 1 FROM ppto_paquete h WHERE h.id_paquete_origen = pq.id)
       ORDER BY pq.id DESC LIMIT 1`;
    if (!p) {
      throw new ConflictException({
        codigo: 'ENVIO_SIN_PAQUETE',
        message: 'Los envíos piden un presupuesto aprobado con el paquete «Implementación de tienda» (sin él no hay subfase a la que cargar la salida)',
      });
    }
    return p;
  }

  private async plantillaPorId(id: number, tx: Tx): Promise<{ id: number; numero_envio: number; nombre: string }> {
    const q = sqlTag(this.sql);
    const [p] = await q.rows<{ id: number; numero_envio: number; nombre: string; activa: boolean }>({ id: I, numero_envio: I, nombre: T, activa: B }, tx)`
      SELECT id, numero_envio, nombre::text AS nombre, activa FROM plantilla_fur WHERE id = ${id}::int`;
    if (!p) throw new BadRequestException(`La plantilla ${id} no existe`);
    if (!p.activa) throw new ConflictException(`La plantilla ${id} está inactiva`);
    return p;
  }

  /** RN-81: la plantilla del cliente de la obra para ese número de envío y, si no hay, la de Tambo. */
  private async plantillaPara(idCentroCosto: number, numero: number, tx: Tx): Promise<{ id: number; numero_envio: number; nombre: string } | null> {
    const q = sqlTag(this.sql);
    const [p] = await q.rows<{ id: number; numero_envio: number; nombre: string }>({ id: I, numero_envio: I, nombre: T }, tx)`
      SELECT p.id, p.numero_envio, p.nombre::text AS nombre
        FROM plantilla_fur p
        LEFT JOIN "CentroCostos" cc ON cc.id = ${idCentroCosto}::int
        JOIN anexos c ON c.id = p.id_cliente
       WHERE p.activa AND p.numero_envio = ${numero}::int
         AND (p.id_cliente = cc.id_anexo OR UPPER(COALESCE(c."NombreComercial", c."Anexo", '')) LIKE '%TAMBO%')
       ORDER BY (p.id_cliente = cc.id_anexo) DESC, p.id LIMIT 1`;
    return p ?? null;
  }

  private async exigirPlantillaCompleta(id: number, tx: Tx): Promise<void> {
    const q = sqlTag(this.sql);
    const [r] = await q.rows<{ total: number; sin: number }>({ total: I, sin: I }, tx)`
      SELECT count(*)::int AS total, count(*) FILTER (WHERE cantidad IS NULL OR cantidad <= 0)::int AS sin FROM plantilla_fur_detalle WHERE id_plantilla = ${id}::int`;
    if (r.total === 0 || r.sin > 0) {
      throw new ConflictException({
        codigo: 'PLANTILLA_INCOMPLETA',
        message: r.total === 0 ? 'La plantilla no tiene productos' : `La plantilla está incompleta: a ${r.sin} producto(s) les falta la cantidad`,
      });
    }
  }

  private async numeroLibre(idCentroCosto: number, pedido: number | null, tx: Tx): Promise<number> {
    const q = sqlTag(this.sql);
    const filas = await q.rows<{ numero: number; anulado: boolean }>({ numero: I, anulado: B }, tx)`
      SELECT numero, (anulado_en IS NOT NULL) AS anulado FROM obra_envio WHERE id_centro_costo = ${idCentroCosto}::int`;
    const max = filas.reduce((a, f) => Math.max(a, f.numero), 0);
    if (pedido === null) return max + 1;
    const existente = filas.find((f) => f.numero === pedido);
    if (!existente) return pedido;
    if (!existente.anulado) throw new ConflictException({ codigo: 'ENVIO_DUPLICADO', message: `La obra ya tiene el envío ${pedido}` });
    return max + 1;
  }

  private async validarProveedores(tx: Tx, ids: readonly number[]): Promise<void> {
    const unicos = [...new Set(ids)];
    if (unicos.length === 0) return;
    const q = sqlTag(this.sql);
    const filas = await q.rows<{ id: number }>({ id: I }, tx)`
      SELECT id FROM anexos WHERE id = ANY(string_to_array(${csv(unicos)}::text, ',')::int[]) AND "tipoAnexo" = 'Proveedor'`;
    const hay = new Set(filas.map((f) => f.id));
    const falta = unicos.find((i) => !hay.has(i));
    if (falta !== undefined) throw new BadRequestException(`El proveedor ${falta} no existe o no es un Anexo de tipo Proveedor`);
  }

  /** ¿Hay envíos abiertos? Lo usarán la liquidación (RN-47) y el paquete «Por envíos» (RN-43). */
  static abierto(estado: EstadoEnvio): boolean {
    return envioAbierto(estado);
  }
}
