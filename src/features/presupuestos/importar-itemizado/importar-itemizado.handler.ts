import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { randomUUID } from 'node:crypto';
import type { AuthUser } from '../../../platform/auth/jwt/auth-user.js';
import { PermisosRolService } from '../../../platform/auth/permisos/permisos-rol.js';
import { sinPermiso } from '../../../platform/auth/usuarios/sin-permiso.js';
import { toDecimalString, toVarchar } from '../../../platform/db/varchar-helpers.js';
import { DB, type Database } from '../../../prisma/prisma.module.js';
import { AlmacenSql, I, T, TN, sqlTag, type Tx } from '../../almacen/shared/almacen-sql.js';
import type { ArchivoExcel } from '../../operaciones-obra/importacion/importacion.handler.js';
import { ESTADOS_EDITABLES, type EstadoPpto } from '../aprobacion/estados.js';
import { bloquearPresupuestoPorCodigo } from '../cotizaciones-ppto/contexto-ppto.js';
import { validarReferenciasCatalogo } from '../plantillas-items/plantillas-items.handler.js';
import { asignarItemsNuevos } from '../procura/generar-paquetes.js';
import { sumarImportes } from '../shared/costos-meta.js';
import { recalcularMeta } from '../shared/recalcular-meta.js';
import { interpretarItemizado, type HojaItemizado, type PartidaXl } from './excel-itemizado.js';
import {
  OpcionesItemizadoDto,
  type DescripcionItemizadoDto,
  type EquivalenciasGuardadasDto,
  type ExistenteItemizadoDto,
  type GuardarEquivalenciasDto,
  type HojaItemizadoDto,
  type ProductoItemizadoDto,
  type VistaPreviaItemizadoDto,
} from './importar-itemizado.dto.js';
import { leerItemizado } from './leer-itemizado.js';
import {
  IndiceProductos,
  buscarUnidad,
  claveDe,
  opcionIgual,
  opcionesParecidas,
  partidasConCapitulos,
  partesDeClave,
  planificar,
  type FasePlan,
  type HojaRelacionada,
  type Opcion,
  type Plan,
  type ProductoCat,
  type UnidadCat,
} from './relacionar.js';

interface Contexto {
  IdPresupuesto: string;
  id_empresa: number | null;
  CodCentroCtoPrincipal: string | null;
  CodCentroCto: string | null;
  id_centro_costo: number | null;
}

const aProducto = (p: ProductoCat): ProductoItemizadoDto => ({ id: p.id, codigo: p.codigo, descripcion: p.descripcion, categoria: p.categoria });

/**
 * Carga el Presupuesto Base desde un itemizado en Excel (plan 22, F3). La vista previa no escribe nada; confirmar reemplaza todo lo que
 * tenga el presupuesto, en una transacción. Nada dudoso se relaciona solo: lo parecido se propone y lo elige una persona.
 */
@Injectable()
export class ImportarItemizadoHandler {
  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly sql: AlmacenSql,
    private readonly permisos: PermisosRolService,
  ) {}

  async importar(
    idOrCode: string,
    archivo: ArchivoExcel | undefined,
    opcionesJson: string | undefined,
    confirmar: boolean,
    user: AuthUser | undefined,
  ): Promise<VistaPreviaItemizadoDto> {
    const ppto = await this.presupuesto(idOrCode);
    this.exigirEditable(ppto.codigo, ppto.estado);
    const opciones = leerOpciones(opcionesJson);
    const { plan, ...vista } = await this.analizar(ppto, await this.leer(archivo), opciones);
    const respuesta = { archivo: archivo?.originalname ?? '', ...vista };
    if (!confirmar) return { ...respuesta, importado: false };

    if (plan.pendientes.length > 0) {
      throw new ConflictException({ codigo: 'IMPORTACION_INCOMPLETA', message: 'Todavía falta resolver algo para cargar el itemizado', pendientes: plan.pendientes });
    }
    if (plan.fases.some((f) => f.capitulos.some((c) => !c.id_capitulo))) await this.exigirCrear(user);
    await this.escribir(ppto.contexto, plan.fases, opciones.reemplazar === true, user?.usuario ?? 'SISTEMA');
    return { ...respuesta, importado: true };
  }

  async guardarEquivalencias(idOrCode: string, dto: GuardarEquivalenciasDto, user: AuthUser | undefined): Promise<EquivalenciasGuardadasDto> {
    await this.presupuesto(idOrCode);
    await validarReferenciasCatalogo(
      this.db,
      dto.equivalencias.map((e) => e.id_producto),
      [],
    );
    // Una sola fila por descripción y unidad: dos iguales en el mismo INSERT … ON CONFLICT serían un error.
    const filas = new Map(dto.equivalencias.map((e) => [claveDe(e.descripcion, e.unidad), { ...partesDeClave(e.descripcion, e.unidad), id_producto: e.id_producto }]));
    if (filas.size > 0) {
      await this.db.transaction((tx) =>
        sqlTag(this.sql).run(tx)`
          INSERT INTO itemizado_equivalencia (descripcion, unidad, id_producto, usuario)
          SELECT x.descripcion, x.unidad, x.id_producto, ${user?.usuario ?? 'SISTEMA'}::text
            FROM jsonb_to_recordset(${JSON.stringify([...filas.values()])}::text::jsonb) AS x(descripcion text, unidad text, id_producto int)
          ON CONFLICT (descripcion, unidad) DO UPDATE SET id_producto = EXCLUDED.id_producto, usuario = EXCLUDED.usuario, updated_at = now()`,
      );
    }
    return { guardadas: filas.size };
  }

  // ---------------------------------------------------------------- lectura

  private async presupuesto(idOrCode: string) {
    const orm = this.db.orm.public.ppto_Principal;
    const n = Number(idOrCode);
    const p = (await orm.first({ IdPresupuesto: toVarchar(idOrCode) })) ?? (Number.isInteger(n) ? await orm.first({ id: n }) : null);
    if (!p) throw new NotFoundException(`Presupuesto ${idOrCode} no encontrado`);
    if (!p.IdPresupuesto) throw new ConflictException('El presupuesto no tiene código: guárdelo antes de cargar un itemizado');
    const codigo = String(p.IdPresupuesto);
    const contexto: Contexto = {
      IdPresupuesto: codigo,
      id_empresa: p.id_empresa ?? null,
      CodCentroCtoPrincipal: (p.CodCentroCtoPrincipal as string | null) ?? null,
      CodCentroCto: (p.CodCentroCto as string | null) ?? null,
      id_centro_costo: p.id_centro_costo ?? null,
    };
    return { codigo, estado: String(p.estado_ppto), contexto };
  }

  private exigirEditable(codigo: string, estado: string): void {
    if (ESTADOS_EDITABLES.includes(estado as EstadoPpto)) return;
    throw new ConflictException({
      codigo: 'PRESUPUESTO_NO_EDITABLE',
      message: `El presupuesto ${codigo} está ${estado}: no se puede cargar un itemizado. Hágalo en una nueva versión o en un presupuesto adicional`,
    });
  }

  /** Un capítulo nuevo entra al catálogo de todos: pide el mismo permiso que crearlo a mano. */
  private async exigirCrear(user: AuthUser | undefined): Promise<void> {
    if (!user) return;
    const p = await this.permisos.obtenerParaUsuario(user);
    const modulo = p.modulos.get('presupuestos');
    if (!p.esAdministrador && !(modulo?.activo && modulo.permisos.crear)) throw sinPermiso('crear', 'Presupuestos (capítulos del catálogo)', 'presupuestos');
  }

  private async leer(archivo: ArchivoExcel | undefined): Promise<HojaItemizado[]> {
    if (!archivo?.buffer?.length) throw new BadRequestException('Falta el archivo .xlsx (campo «archivo»)');
    let hojas: HojaItemizado[];
    try {
      hojas = interpretarItemizado(await leerItemizado(archivo.buffer));
    } catch {
      throw new BadRequestException('No se pudo leer el archivo: debe ser un libro .xlsx válido');
    }
    if (hojas.length === 0) {
      throw new BadRequestException('El libro no trae ninguna hoja con los títulos ITEM, DESCRIPCIÓN, CANTIDAD, PRECIO y TOTAL');
    }
    return hojas;
  }

  private async analizar(ppto: { codigo: string; contexto: Contexto }, hojas: HojaItemizado[], opciones: OpcionesItemizadoDto) {
    const [fases, unidades, productos, recordadas, { existente, bloqueos }] = await Promise.all([
      this.fases(ppto.contexto),
      this.unidades(),
      this.productos(),
      this.recordadas(),
      this.existente(ppto.codigo),
    ]);
    const capitulosDe = await this.capitulos(fases);

    const relacionadas: HojaRelacionada[] = hojas.map((hoja) => {
      const elegida = opciones.hojas?.find((h) => h.nombre === hoja.nombre);
      const idFase = elegida?.id_fase ?? null;
      const id_fase = idFase !== null && fases.some((f) => f.id === idFase) ? idFase : (opcionIgual(fases, hoja.nombre)?.id ?? null);
      const catalogo = id_fase ? (capitulosDe.get(id_fase) ?? []) : [];
      return {
        hoja,
        incluir: elegida?.incluir ?? hoja.propuesta,
        id_fase,
        capitulos: hoja.capitulos.map((capitulo) => {
          const o = opciones.capitulos?.find((c) => c.hoja === hoja.nombre && c.fila === capitulo.fila);
          const nuevo = o?.nombre_nuevo?.trim().replace(/\s+/g, ' ').toUpperCase() || null;
          const elegido = catalogo.find((c) => c.id === o?.id_capitulo) ?? opcionIgual(catalogo, nuevo ?? capitulo.nombre);
          return { capitulo, id_capitulo: elegido?.id ?? null, nombre_nuevo: elegido || !id_fase ? null : nuevo };
        }),
      };
    });

    const porId = new Map(productos.map((p) => [p.id, p]));
    const indice = new IndiceProductos(productos);
    const descripciones = new Map<string, DescripcionItemizadoDto & { idUnidad: number | null }>();
    for (const p of relacionadas.filter((h) => h.incluir).flatMap((h) => h.hoja.capitulos.flatMap((c) => c.partidas))) {
      const clave = claveDe(p.descripcion, p.unidad);
      let d = descripciones.get(clave);
      if (!d) {
        const idUnidad = buscarUnidad(unidades, p.unidad);
        const recordado = porId.get(recordadas.get(clave) ?? 0);
        const producto = recordado ?? indice.igual(p.descripcion, idUnidad);
        d = {
          clave,
          descripcion: p.descripcion,
          unidad: p.unidad,
          unidad_reconocida: idUnidad !== null,
          veces: 0,
          con_cantidad: false,
          importe: 0,
          producto: producto ? aProducto(producto) : null,
          origen: recordado ? 'RECORDADA' : producto ? 'IGUAL' : null,
          sugerencias: producto ? [] : indice.parecidos(p.descripcion).map(aProducto),
          idUnidad,
        };
        descripciones.set(clave, d);
      }
      d.veces++;
      d.con_cantidad ||= p.cantidad > 0;
      d.importe += p.importe;
    }
    const de = (p: PartidaXl) => descripciones.get(claveDe(p.descripcion, p.unidad));
    const plan: Plan = planificar(
      relacionadas,
      (p) => porId.get(de(p)?.producto?.id ?? 0) ?? null,
      (p) => de(p)?.idUnidad ?? null,
      opciones.omitir_vacias === true,
    );

    return {
      plan,
      hojas: relacionadas.map((r): HojaItemizadoDto => {
        const catalogo = r.id_fase ? (capitulosDe.get(r.id_fase) ?? []) : [];
        const { nombre, motivo, total_excel, total_filas, fuera_del_total, avisos, errores } = r.hoja;
        return {
          nombre,
          incluir: r.incluir,
          motivo,
          id_fase: r.id_fase,
          sugerencias: partidasConCapitulos(fases, capitulosDe, r.hoja.capitulos.map((c) => c.nombre)),
          total_excel,
          total_filas,
          fuera_del_total,
          capitulos: r.capitulos.map(({ capitulo: c, id_capitulo, nombre_nuevo }) => ({
            fila: c.fila,
            numero: c.numero,
            nombre: c.nombre,
            partidas: c.partidas.length,
            con_cantidad: c.partidas.filter((p) => p.cantidad > 0).length,
            importe: c.partidas.reduce((s, p) => s + p.importe, 0),
            id_capitulo,
            nombre_nuevo,
            sugerencias: id_capitulo ? [] : opcionesParecidas(catalogo, c.nombre),
          })),
          catalogo,
          avisos,
          errores,
        };
      }),
      fases,
      descripciones: [...descripciones.values()].map(({ idUnidad: _unidad, ...d }) => d),
      existente,
      bloqueos,
      pendientes: plan.pendientes,
      unidos: plan.unidos,
      partidas: plan.partidas,
      omitidas: plan.omitidas,
      total: plan.total,
    };
  }

  /** Las mismas partidas que ofrece el asistente: las del centro de costos principal y la empresa del presupuesto. */
  private async fases(c: Contexto): Promise<Opcion[]> {
    return sqlTag(this.sql).rows<Opcion>({ id: T, nombre: T })`
      WITH cc AS (
        SELECT p.id_centro_costos_principal AS principal, COALESCE(p.id_empresa, cp.id_empresa) AS empresa
          FROM "CentroCostos" p LEFT JOIN centro_costos_principal cp ON cp.id = p.id_centro_costos_principal
         WHERE p.id = ${c.id_centro_costo ?? 0}::int)
      SELECT f."IdpptoFase"::text AS id, f."FaseProyecto"::text AS nombre
        FROM "ppto_Fases" f LEFT JOIN cc ON true
       WHERE f."IdpptoFase" IS NOT NULL AND f."FaseProyecto" IS NOT NULL
         AND (cc.principal IS NULL OR f.id_centro_costos_principal = cc.principal)
         AND (cc.empresa IS NULL OR f.id_empresa IS NULL OR f.id_empresa = cc.empresa)
       ORDER BY 2, 1`;
  }

  private async capitulos(fases: readonly Opcion[]): Promise<Map<string, Opcion[]>> {
    const filas = await sqlTag(this.sql).rows<Opcion & { fase: string }>({ id: T, nombre: T, fase: T })`
      SELECT "IdpptoFaseCategoria"::text AS id, "Descripcion"::text AS nombre, "IdpptoFase"::text AS fase
        FROM "ppto_FasesCategorias" WHERE "IdpptoFaseCategoria" IS NOT NULL AND "Descripcion" IS NOT NULL AND "IdpptoFase" IS NOT NULL
       ORDER BY 2, id`;
    const mapa = new Map<string, Opcion[]>(fases.map((f) => [f.id, []]));
    for (const { fase, id, nombre } of filas) mapa.get(fase)?.push({ id, nombre });
    return mapa;
  }

  private async unidades(): Promise<UnidadCat[]> {
    const filas = await sqlTag(this.sql).rows<{ id: number; codigo: string; descripcion: string; simbolo: string | null }>({ id: I, codigo: T, descripcion: T, simbolo: TN })`
      SELECT id, codigo::text AS codigo, descripcion::text AS descripcion, simbolo::text AS simbolo FROM unidad_medida WHERE estado ORDER BY id`;
    return filas.map((u) => ({ id: u.id, nombres: [u.simbolo ?? '', u.codigo, u.descripcion] }));
  }

  private productos(): Promise<ProductoCat[]> {
    return sqlTag(this.sql).rows<ProductoCat>({ id: I, codigo: T, descripcion: T, id_unidad_medida: I, categoria: TN })`
      SELECT p.id, p.codigo::text AS codigo, p.descripcion::text AS descripcion, p.id_unidad_medida, c.descripcion::text AS categoria
        FROM producto p JOIN categoria c ON c.id = p.id_categoria WHERE p.estado ORDER BY p.id`;
  }

  private async recordadas(): Promise<Map<string, number>> {
    const filas = await sqlTag(this.sql).rows<{ clave: string; id_producto: number }>({ clave: T, id_producto: I })`
      SELECT descripcion || '|' || unidad AS clave, id_producto FROM itemizado_equivalencia`;
    return new Map(filas.map((f) => [f.clave, f.id_producto]));
  }

  /** Lo que se reemplazaría y lo que lo impide: perderlo no se puede deshacer. */
  private async existente(codigo: string, tx?: Tx): Promise<{ existente: ExistenteItemizadoDto; bloqueos: string[] }> {
    const [f] = await sqlTag(this.sql).rows<ExistenteItemizadoDto & { cotizaciones: number; compras: number; metrados: number; metas: number }>(
      { partidas: I, capitulos: I, items: I, cotizaciones: I, compras: I, metrados: I, metas: I },
      tx,
    )`
      WITH sub AS (SELECT id FROM "ppto_DetalleFasesCate" WHERE "IdPresupuesto" = ${codigo}::text),
           it AS (SELECT id, "CostoUnitarioMeta" AS meta FROM "ppto_DetalleItems" WHERE "IdPresupuesto" = ${codigo}::text)
      SELECT (SELECT count(*)::int FROM "ppto_DetalleFases" WHERE "IdPresupuesto" = ${codigo}::text) AS partidas,
             (SELECT count(*)::int FROM sub) AS capitulos,
             (SELECT count(*)::int FROM it) AS items,
             (SELECT count(*)::int FROM ppto_cotizacion c JOIN "ppto_Principal" p ON p.id = c.id_presupuesto WHERE p."IdPresupuesto" = ${codigo}::text) AS cotizaciones,
             (SELECT count(*)::int FROM requerimiento_detalle WHERE id_ppto_item IN (SELECT id FROM it) OR id_ppto_detalle_categoria IN (SELECT id FROM sub))
               + (SELECT count(*)::int FROM "ordenCompraDetalle" WHERE id_ppto_detalle_categoria IN (SELECT id FROM sub))
               + (SELECT count(*)::int FROM almacen_documento_detalle WHERE id_ppto_detalle_categoria IN (SELECT id FROM sub)) AS compras,
             (SELECT count(*)::int FROM ppto_item_metrado WHERE id_item IN (SELECT id FROM it)) AS metrados,
             (SELECT count(*)::int FROM it WHERE meta IS NOT NULL) AS metas`;
    const bloqueos: string[] = [];
    if (f.cotizaciones > 0) bloqueos.push(`El presupuesto tiene cotizaciones (${f.cotizaciones})`);
    if (f.compras > 0) bloqueos.push(`Hay requerimientos, órdenes o salidas de almacén que usan sus partidas (${f.compras} líneas)`);
    if (f.metrados > 0) bloqueos.push(`Hay partidas con metrado (${f.metrados})`);
    if (f.metas > 0) bloqueos.push(`Hay partidas con precio Meta propio (${f.metas})`);
    return { existente: { partidas: f.partidas, capitulos: f.capitulos, items: f.items }, bloqueos };
  }

  // ---------------------------------------------------------------- escritura

  private async escribir(c: Contexto, fases: readonly FasePlan[], reemplazar: boolean, usuario: string): Promise<void> {
    const codigo = c.IdPresupuesto;
    const lote = randomUUID().slice(0, 8);
    const comun = {
      IdPresupuesto: toVarchar(codigo),
      id_empresa: c.id_empresa,
      CodCentroCtoPrincipal: c.CodCentroCtoPrincipal === null ? null : toVarchar(c.CodCentroCtoPrincipal),
      CodCentroCto: c.CodCentroCto === null ? null : toVarchar(c.CodCentroCto),
      id_centro_costo: c.id_centro_costo,
      Usuario: toVarchar(usuario),
      FechaCreacion: toVarchar(new Date().toISOString()),
    };
    await this.db.transaction(async (tx) => {
      const orm = tx.orm.public;
      const bloqueado = await bloquearPresupuestoPorCodigo(this.sql, tx, codigo);
      if (!bloqueado) throw new NotFoundException(`Presupuesto ${codigo} no encontrado`);
      this.exigirEditable(codigo, bloqueado.estado);
      // Con el presupuesto bloqueado: pudo cambiar desde la vista previa.
      const { existente, bloqueos } = await this.existente(codigo, tx);
      if (bloqueos.length > 0) {
        throw new ConflictException({ codigo: 'IMPORTACION_BLOQUEADA', message: `No se puede reemplazar lo que tiene el presupuesto: ${bloqueos.join('; ')}`, bloqueos });
      }
      if (existente.partidas + existente.capitulos + existente.items > 0) {
        if (!reemplazar) {
          throw new ConflictException({ codigo: 'PRESUPUESTO_CON_PARTIDAS', message: 'El presupuesto ya tiene partidas: confirme que quiere reemplazarlas', existente });
        }
        await orm.ppto_DetalleFasesCate.where((x: any) => x.IdPresupuesto.eq(toVarchar(codigo))).deleteAndCount();
        await orm.ppto_DetalleFases.where((x: any) => x.IdPresupuesto.eq(toVarchar(codigo))).deleteAndCount();
      }

      const items: object[] = [];
      for (const [i, fase] of fases.entries()) {
        const detalle = `DF-${lote}-${i}`;
        const totales = fase.capitulos.map((k) => sumarImportes(k.items.map((x) => x.CostoTotal)));
        await orm.ppto_DetalleFases.create({
          ...comun,
          IdPresupuestoDetalle: toVarchar(detalle),
          IdpptoFase: toVarchar(fase.id_fase),
          CostoDirecto: toDecimalString(sumarImportes(totales)),
        } as any);
        for (const [j, capitulo] of fase.capitulos.entries()) {
          let idCapitulo = capitulo.id_capitulo;
          if (!idCapitulo) {
            idCapitulo = `CAT-${lote}-${i}-${j}`;
            await orm.ppto_FasesCategorias.create({
              IdpptoFaseCategoria: toVarchar(idCapitulo),
              IdpptoFase: toVarchar(fase.id_fase),
              Descripcion: toVarchar(capitulo.nombre_nuevo ?? ''),
            });
          }
          const creado = await orm.ppto_DetalleFasesCate.create({
            ...comun,
            IdPresupuestoDetalleCategoria: toVarchar(`DFC-${lote}-${i}-${j}`),
            IdPresupuestoDetalle: toVarchar(detalle),
            IdpptoFase: toVarchar(fase.id_fase),
            IdpptoFaseCategoria: toVarchar(idCapitulo),
            CostoDirecto: toDecimalString(totales[j]),
          } as any);
          items.push(...capitulo.items.map((x, Orden) => ({ ...x, Orden, sub: creado.id })));
        }
      }

      const nuevos = await sqlTag(this.sql).rows<{ id: number }>({ id: I }, tx)`
        INSERT INTO "ppto_DetalleItems" (id_detalle_categoria, "IdPresupuesto", id_producto, id_unidad_medida, "Item", "Cantidad", "CostoUnitario",
                                         "PrecioVenta", "CostoTotal", "VentaTotal", "CostoTotalMeta", "Orden", "Acotacion", "Subtitulo")
        SELECT x.sub, ${codigo}::text, x.id_producto, x.id_unidad_medida, x."Item", round(x."Cantidad", 2), round(x."CostoUnitario", 2),
               0.00, round(x."CostoTotal", 2), 0.00, round(x."CostoTotal", 2), x."Orden", x."Acotacion", x."Subtitulo"
          FROM jsonb_to_recordset(${JSON.stringify(items)}::text::jsonb)
               AS x(sub int, id_producto int, id_unidad_medida int, "Item" text, "Cantidad" numeric, "CostoUnitario" numeric, "CostoTotal" numeric,
                    "Orden" int, "Acotacion" text, "Subtitulo" text)
         ORDER BY x.sub, x."Orden"
        RETURNING id`;
      await recalcularMeta(this.sql, tx, codigo);
      await asignarItemsNuevos(
        this.sql,
        tx,
        codigo,
        nuevos.map((n) => n.id),
      );
    });
  }
}

function leerOpciones(json: string | undefined): OpcionesItemizadoDto {
  if (!json) return {};
  let crudo: unknown;
  try {
    crudo = JSON.parse(json);
  } catch {
    throw new BadRequestException('«opciones» no es un JSON válido');
  }
  if (typeof crudo !== 'object' || crudo === null || Array.isArray(crudo)) throw new BadRequestException('«opciones» debe ser un objeto');
  const dto = plainToInstance(OpcionesItemizadoDto, crudo);
  if (validateSync(dto, { whitelist: true }).length > 0) throw new BadRequestException('«opciones» trae datos que no son válidos');
  return dto;
}
