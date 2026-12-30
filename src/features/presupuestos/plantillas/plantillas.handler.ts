import { BadRequestException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { DB, type Database } from '../../../prisma/prisma.module.js';
import {
  PlantillaCompletaResponseDto,
  PlantillaResponseDto,
  CreatePlantillaDto,
  AplicarPlantillaDto,
  AplicarPlantillaResultDto,
  UpsertPlantillaFaseDto,
  UpsertPlantillaResumenDto,
  FusionarPlantillaDto,
  FusionarPlantillaResultDto,
} from './plantillas.dto.js';
import { toVarchar, toDecimalString } from '../../../platform/db/varchar-helpers.js';
import { AlmacenSql, I, T, sqlTag } from '../../almacen/shared/almacen-sql.js';
import { sumarTotales } from '../plantillas-items/plantillas-items.handler.js';
import { recalcularMeta } from '../shared/recalcular-meta.js';
import { asignarItemsNuevos } from '../procura/generar-paquetes.js';
import { FASE_RESUMEN_CODIGO } from '../resumen-categorias/resumen-categorias.js';
import {
  asegurarFasePlantillaResumen,
  esPlantillaResumenCategorias,
  resolverFilasBaseResumen,
  sincronizarFilasPlantillaResumen,
} from './plantilla-resumen-categorias.js';

@Injectable()
export class PlantillasHandler {
  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly sql: AlmacenSql,
  ) {}

  async listActivas(): Promise<any[]> {
    const plantillas = await this.db.orm.public.ppto_Plantillas
      .where({ Activo: true })
      .orderBy((p: any) => p.id.desc())
      .all();
    return this.enriquecerListado(plantillas);
  }

  async getCompleta(idPlantilla: string): Promise<PlantillaCompletaResponseDto> {
    const plantilla = await this.db.orm.public.ppto_Plantillas.first({ IdPlantilla: toVarchar(idPlantilla) });
    if (!plantilla) throw new NotFoundException(`Plantilla ${idPlantilla} no encontrada`);

    const fases = await this.db.orm.public.ppto_Plantillas_Fases
      .where((f: any) => f.IdPlantilla.eq(toVarchar(idPlantilla)))
      .orderBy((f: any) => f.Orden.asc())
      .all();

    const resultFases = await Promise.all(
      fases.map(async (fase: any) => {
        // Buscar el nombre real de la fase maestra
        const faseMaestra = await this.db.orm.public.ppto_Fases.first({ IdpptoFase: fase.IdpptoFase });
        
        const categorias = await this.db.orm.public.ppto_Plantillas_Categorias
          .where((c: any) => c.IdPlantillaFase.eq(fase.IdPlantillaFase))
          .orderBy((c: any) => c.id.asc())
          .all();

        const esFaseResumen = fase.IdpptoFase === FASE_RESUMEN_CODIGO;
        const resultCats = await Promise.all(
          categorias.map(async (cat: any) => {
            const catMaestra = await this.db.orm.public.ppto_FasesCategorias.first({ IdpptoFaseCategoria: cat.IdpptoFaseCategoria });
            const catGlobal = cat.id_categoria ? await this.db.orm.public.categoria.first({ id: cat.id_categoria }) : null;
            const items = await this.db.orm.public.ppto_Plantillas_Items
              .where((i: any) => i.id_plantilla_categoria.eq(cat.id))
              .all();
            const totales = sumarTotales(items.map((i: any) => ({ CostoTotal: Number(i.CostoTotal), VentaTotal: Number(i.VentaTotal) })));
            const acotacionUnica = esFaseResumen && items.length === 1 ? (items[0].Acotacion as string | null)?.trim() : undefined;
            const costoReferencial = esFaseResumen
              ? (cat.CostoReferencial !== null && cat.CostoReferencial !== undefined
                  ? Number(cat.CostoReferencial)
                  : Number(items[0]?.CostoTotal ?? 0))
              : (cat.CostoReferencial ? Number(cat.CostoReferencial) : undefined);
            return {
              id: cat.id,
              IdPlantillaFase: cat.IdPlantillaFase as string,
              IdpptoFaseCategoria: cat.IdpptoFaseCategoria as string,
              NombreCategoria: (acotacionUnica || (catMaestra?.Descripcion as string | undefined)),
              CostoReferencial: costoReferencial,
              id_categoria: cat.id_categoria as number | undefined,
              categoria: catGlobal ? { id: catGlobal.id, descripcion: catGlobal.descripcion as string } : undefined,
              totalItems: items.length,
              VentaReferencial: items.length ? totales.ventaTotal : undefined,
            };
          })
        );

        return {
          id: fase.id,
          IdPlantillaFase: fase.IdPlantillaFase as string,
          IdpptoFase: fase.IdpptoFase as string,
          NombreFase: faseMaestra?.FaseProyecto as string | undefined,
          Orden: fase.Orden,
          categorias: resultCats,
        };
      })
    );

    return {
      id: plantilla.id,
      IdPlantilla: plantilla.IdPlantilla as string,
      Nombre: plantilla.Nombre as string,
      Descripcion: plantilla.Descripcion as string | undefined,
      Activo: plantilla.Activo,
      FechaCreacion: plantilla.FechaCreacion?.toString() as string,
      esResumenCategorias: esPlantillaResumenCategorias(resultFases),
      fases: resultFases,
    };
  }

  /**
   * Copia las fases y categorías de una plantilla en un presupuesto existente.
   *
   * - Modo `agregar` (por defecto): conserva lo que ya tiene el presupuesto y solo inserta
   *   las fases/categorías que faltan (no duplica: misma fase → se reutiliza su detalle;
   *   misma categoría dentro de la fase → se omite).
   * - Modo `reemplazar`: borra antes todas las fases y categorías del presupuesto.
   * - El contexto (empresa, centro de costo) se toma del propio presupuesto.
   * - Todo corre en una transacción: si algo falla, no queda nada a medias.
   */
  async aplicarPlantilla(idPresupuesto: string, dto: AplicarPlantillaDto): Promise<AplicarPlantillaResultDto> {
    const presupuesto = await this.db.orm.public.ppto_Principal.first({ IdPresupuesto: toVarchar(idPresupuesto) });
    if (!presupuesto) throw new NotFoundException(`Presupuesto ${idPresupuesto} no encontrado`);

    const plantillaCompleta = await this.getCompleta(dto.IdPlantilla);
    const modo = dto.Modo ?? 'agregar';
    const usuario = toVarchar(dto.Usuario || 'SISTEMA_PLANTILLA');
    const ahora = toVarchar(new Date().toISOString());
    const stamp = Date.now();

    const contexto = {
      IdPresupuesto: toVarchar(idPresupuesto),
      id_empresa: presupuesto.id_empresa ?? dto.id_empresa,
      CodCentroCtoPrincipal: toVarchar((presupuesto.CodCentroCtoPrincipal as string | null) ?? dto.CodCentroCtoPrincipal ?? ''),
      CodCentroCto: toVarchar((presupuesto.CodCentroCto as string | null) ?? dto.CodCentroCto ?? ''),
      id_centro_costo: presupuesto.id_centro_costo ?? dto.id_centro_costo,
    };

    return this.db.transaction(async (tx) => {
      const itemsNuevos: number[] = [];
      const orm = tx.orm.public;

      if (modo === 'reemplazar') {
        await orm.ppto_DetalleFasesCate.where((c: any) => c.IdPresupuesto.eq(toVarchar(idPresupuesto))).deleteAndCount();
        await orm.ppto_DetalleFases.where((d: any) => d.IdPresupuesto.eq(toVarchar(idPresupuesto))).deleteAndCount();
      }

      const fasesExistentes = await orm.ppto_DetalleFases
        .where((d: any) => d.IdPresupuesto.eq(toVarchar(idPresupuesto)))
        .all();
      const catsExistentes = await orm.ppto_DetalleFasesCate
        .where((c: any) => c.IdPresupuesto.eq(toVarchar(idPresupuesto)))
        .all();

      // IdpptoFase -> IdPresupuestoDetalle (el primero, si hubiera duplicados históricos)
      const detallePorFase = new Map<string, string>();
      for (const f of fasesExistentes) {
        if (f.IdpptoFase && f.IdPresupuestoDetalle && !detallePorFase.has(f.IdpptoFase)) {
          detallePorFase.set(f.IdpptoFase, f.IdPresupuestoDetalle);
        }
      }
      // "IdPresupuestoDetalle|IdpptoFaseCategoria" ya presentes
      const catsPresentes = new Set(
        catsExistentes.map((c: any) => `${c.IdPresupuestoDetalle}|${c.IdpptoFaseCategoria}`),
      );

      let fasesAgregadas = 0;
      let categoriasAgregadas = 0;
      let fasesOmitidas = 0;
      let categoriasOmitidas = 0;
      const detallesTocados = new Set<string>();

      for (const [i, fase] of plantillaCompleta.fases.entries()) {
        let idDetalle = detallePorFase.get(fase.IdpptoFase);
        if (idDetalle) {
          fasesOmitidas++;
        } else {
          idDetalle = `DF-${stamp}-${i}`;
          await orm.ppto_DetalleFases.create({
            ...contexto,
            IdPresupuestoDetalle: toVarchar(idDetalle),
            IdpptoFase: toVarchar(fase.IdpptoFase),
            CostoDirecto: toDecimalString(0),
            Usuario: usuario,
            FechaCreacion: ahora,
          });
          detallePorFase.set(fase.IdpptoFase, idDetalle);
          fasesAgregadas++;
        }

        for (const [j, cat] of (fase.categorias ?? []).entries()) {
          if (!cat.IdpptoFaseCategoria) continue;
          const clave = `${idDetalle}|${cat.IdpptoFaseCategoria}`;
          if (catsPresentes.has(clave)) {
            categoriasOmitidas++;
            continue;
          }
          const nuevaCat = await orm.ppto_DetalleFasesCate.create({
            IdPresupuestoDetalleCategoria: toVarchar(`DFC-${stamp}-${i}-${j}`),
            IdPresupuestoDetalle: toVarchar(idDetalle),
            IdPresupuesto: contexto.IdPresupuesto,
            IdpptoFase: toVarchar(fase.IdpptoFase),
            IdpptoFaseCategoria: toVarchar(cat.IdpptoFaseCategoria),
            id_empresa: contexto.id_empresa,
            CodCentroCto: contexto.CodCentroCto,
            id_centro_costo: contexto.id_centro_costo,
            CostoDirecto: toDecimalString(cat.CostoReferencial ?? 0),
            Usuario: usuario,
            FechaCreacion: ahora,
          });
          catsPresentes.add(clave);
          detallesTocados.add(idDetalle);
          categoriasAgregadas++;

          // Si la partida de la plantilla tiene ítems, copiarlos a ppto_DetalleItems
          if (cat.id) {
            const itemsPlantilla = await orm.ppto_Plantillas_Items
              .where((it: any) => it.id_plantilla_categoria.eq(cat.id))
              .orderBy((it: any) => it.Orden.asc())
              .all();

            for (const it of itemsPlantilla) {
              const esResumen = fase.IdpptoFase === FASE_RESUMEN_CODIGO;
              const creado = await orm.ppto_DetalleItems.create({
                id_detalle_categoria: nuevaCat.id,
                IdPresupuesto: contexto.IdPresupuesto,
                id_producto: it.id_producto,
                id_unidad_medida: it.id_unidad_medida,
                Item: it.Item,
                Cantidad: it.Cantidad,
                CostoUnitario: it.CostoUnitario,
                PrecioVenta: it.PrecioVenta,
                CostoTotal: it.CostoTotal,
                VentaTotal: it.VentaTotal,
                ...(esResumen ? { CostoUnitarioMeta: it.CostoUnitario, CostoTotalMeta: it.CostoTotal } : {}),
                Orden: it.Orden,
                Acotacion: it.Acotacion,
                Subtitulo: it.Subtitulo,
              });
              itemsNuevos.push(creado.id);
            }
          }
        }
      }

      // El costo directo de la fase es la suma de sus categorías.
      for (const idDetalle of detallesTocados) {
        const cats = await orm.ppto_DetalleFasesCate
          .where((c: any) => c.IdPresupuestoDetalle.eq(toVarchar(idDetalle)))
          .all();
        const suma = cats.reduce((acc: number, c: any) => acc + (Number(c.CostoDirecto) || 0), 0);
        await orm.ppto_DetalleFases
          .where((f: any) => f.IdPresupuestoDetalle.eq(toVarchar(idDetalle)))
          .update({ CostoDirecto: toDecimalString(suma) });
      }

      // Plan 11: los ítems copiados nacen sin precio Meta propio (su Meta es el Base) y el Meta se rearma en subfases, fases y presupuesto.
      await recalcularMeta(this.sql, tx, idPresupuesto);
      // Plan 13 (D-16): en una versión con paquetes, los ítems de la plantilla entran al de su categoría.
      await asignarItemsNuevos(this.sql, tx, idPresupuesto, itemsNuevos);

      return { success: true, modo, fasesAgregadas, categoriasAgregadas, fasesOmitidas, categoriasOmitidas };
    });
  }

  async listTodas(): Promise<PlantillaResponseDto[]> {
    const plantillas = await this.db.orm.public.ppto_Plantillas
      .orderBy((p: any) => p.id.desc())
      .all();
    return this.enriquecerListado(plantillas);
  }

  async createPlantilla(dto: CreatePlantillaDto): Promise<PlantillaResponseDto> {
    const IdPlantilla = dto.IdPlantilla || `TPL-${Date.now()}`;
    const esResumen = dto.tipo === 'resumen_categorias';
    if (!esResumen) {
      const created = await this.db.orm.public.ppto_Plantillas.create({
        IdPlantilla: toVarchar(IdPlantilla),
        Nombre: toVarchar(dto.Nombre),
        Descripcion: dto.Descripcion ? toVarchar(dto.Descripcion) : undefined,
      });
      return { ...this.mapToResponse(created), esResumenCategorias: false };
    }

    const created = await this.db.transaction(async (tx) => {
      const nueva = await tx.orm.public.ppto_Plantillas.create({
        IdPlantilla: toVarchar(IdPlantilla),
        Nombre: toVarchar(dto.Nombre),
        Descripcion: dto.Descripcion ? toVarchar(dto.Descripcion) : undefined,
      });
      if (dto.cargarCategoriasBase) {
        const filasBase = await resolverFilasBaseResumen(this.sql, tx);
        await sincronizarFilasPlantillaResumen(this.sql, tx, IdPlantilla, filasBase);
      } else {
        await asegurarFasePlantillaResumen(this.sql, tx, IdPlantilla);
      }
      return nueva;
    });
    return { ...this.mapToResponse(created), esResumenCategorias: true };
  }

  async updateResumenCategorias(
    idPlantilla: string,
    dto: UpsertPlantillaResumenDto,
  ): Promise<PlantillaCompletaResponseDto> {
    const plantilla = await this.db.orm.public.ppto_Plantillas.first({ IdPlantilla: toVarchar(idPlantilla) });
    if (!plantilla) throw new NotFoundException(`Plantilla ${idPlantilla} no encontrada`);
    await this.db.transaction(async (tx) => {
      await sincronizarFilasPlantillaResumen(this.sql, tx, idPlantilla, dto.filas);
    });
    return this.getCompleta(idPlantilla);
  }

  async updatePlantilla(idPlantilla: string, dto: any): Promise<PlantillaResponseDto> {
    const plantilla = await this.db.orm.public.ppto_Plantillas.first({ IdPlantilla: toVarchar(idPlantilla) });
    if (!plantilla) throw new NotFoundException('Plantilla no encontrada');

    const updateData: any = {};
    if (dto.Nombre !== undefined) updateData.Nombre = toVarchar(dto.Nombre);
    if (dto.Descripcion !== undefined) updateData.Descripcion = toVarchar(dto.Descripcion);
    if (dto.Activo !== undefined) updateData.Activo = dto.Activo;

    const updated = await this.db.orm.public.ppto_Plantillas.where({ IdPlantilla: toVarchar(idPlantilla) }).update(updateData);
    return this.mapToResponse(updated);
  }

  /**
   * Sincroniza la estructura (fases y partidas) de la plantilla en una transacción.
   *
   * - Fase: se reconoce por `IdPlantillaFase` (solo entre las fases de ESTA plantilla;
   *   un código ajeno, p. ej. al copiar de otra plantilla, se trata como fase nueva).
   * - Partida: se reconoce por `id` (solo entre las partidas actuales de la plantilla).
   *   Se conservan `id_categoria` y sus ítems; si la partida tiene ítems, su
   *   `CostoReferencial` lo manda la suma de ítems y no se sobrescribe.
   * - Lo que no viene en el payload se elimina (los ítems caen en cascada).
   */
  async updateFases(idPlantilla: string, fases: UpsertPlantillaFaseDto[]): Promise<{ success: boolean }> {
    const idVarchar = toVarchar(idPlantilla);
    const plantilla = await this.db.orm.public.ppto_Plantillas.first({ IdPlantilla: idVarchar });
    if (!plantilla) throw new NotFoundException('Plantilla no encontrada');
    const stamp = Date.now();
    const entrada = Array.isArray(fases) ? fases : [];

    await this.db.transaction(async (tx) => {
      const orm = tx.orm.public;
      const fasesActuales = await orm.ppto_Plantillas_Fases.where((f: any) => f.IdPlantilla.eq(idVarchar)).all();
      const codigosActuales = fasesActuales.map((f: any) => f.IdPlantillaFase as string).filter(Boolean);
      const catsActuales = codigosActuales.length
        ? await orm.ppto_Plantillas_Categorias.where((c: any) => c.IdPlantillaFase.in(codigosActuales)).all()
        : [];
      const idsCats = catsActuales.map((c: any) => c.id as number);
      const itemsActuales = idsCats.length
        ? await orm.ppto_Plantillas_Items.where((i: any) => i.id_plantilla_categoria.in(idsCats)).all()
        : [];

      const fasesExistentes = new Set<string>(codigosActuales);
      const catsExistentes = new Set<number>(idsCats);
      const catsConItems = new Set<number>(itemsActuales.map((i: any) => i.id_plantilla_categoria as number));
      const fasesConservadas = new Set<string>();
      const catsConservadas = new Set<number>();

      for (const [i, f] of entrada.entries()) {
        let codigo = f.IdPlantillaFase && fasesExistentes.has(f.IdPlantillaFase) && !fasesConservadas.has(f.IdPlantillaFase)
          ? f.IdPlantillaFase
          : undefined;
        if (codigo) {
          await orm.ppto_Plantillas_Fases
            .where({ IdPlantillaFase: toVarchar(codigo) })
            .update({ IdpptoFase: toVarchar(f.IdpptoFase), Orden: f.Orden ?? i });
        } else {
          codigo = `TPLF-${stamp}-${i}`;
          await orm.ppto_Plantillas_Fases.create({
            IdPlantillaFase: toVarchar(codigo),
            IdPlantilla: idVarchar,
            IdpptoFase: toVarchar(f.IdpptoFase),
            Orden: f.Orden ?? i,
          });
        }
        fasesConservadas.add(codigo);

        for (const cat of f.categorias ?? []) {
          const costo = cat.CostoReferencial !== undefined && cat.CostoReferencial !== null
            ? toDecimalString(Number(cat.CostoReferencial) || 0)
            : null;
          const idCategoria = cat.id_categoria ? Number(cat.id_categoria) : null;
          const idCat = cat.id ? Number(cat.id) : 0;

          if (idCat && catsExistentes.has(idCat) && !catsConservadas.has(idCat)) {
            const datos: any = {
              IdPlantillaFase: toVarchar(codigo),
              IdpptoFaseCategoria: toVarchar(cat.IdpptoFaseCategoria),
              id_categoria: idCategoria,
            };
            if (!catsConItems.has(idCat)) datos.CostoReferencial = costo;
            await orm.ppto_Plantillas_Categorias.where({ id: idCat }).update(datos);
            catsConservadas.add(idCat);
          } else {
            await orm.ppto_Plantillas_Categorias.create({
              IdPlantillaFase: toVarchar(codigo),
              IdpptoFaseCategoria: toVarchar(cat.IdpptoFaseCategoria),
              CostoReferencial: costo,
              id_categoria: idCategoria,
            } as any);
          }
        }
      }

      const catsABorrar = idsCats.filter((id) => !catsConservadas.has(id));
      if (catsABorrar.length) {
        await orm.ppto_Plantillas_Categorias.where((c: any) => c.id.in(catsABorrar)).deleteAndCount();
      }
      const fasesABorrar = codigosActuales.filter((c) => !fasesConservadas.has(c));
      if (fasesABorrar.length) {
        // Partidas que hubieran quedado colgando de esas fases (no deberían, pero por seguridad).
        await orm.ppto_Plantillas_Categorias.where((c: any) => c.IdPlantillaFase.in(fasesABorrar)).deleteAndCount();
        await orm.ppto_Plantillas_Fases.where((f: any) => f.IdPlantillaFase.in(fasesABorrar)).deleteAndCount();
      }
    });
    return { success: true };
  }

  /**
   * Fusiona la plantilla origen dentro de la destino (todo en una transacción).
   *
   * - Fase ya presente en el destino (misma `IdpptoFase`) → se reutiliza; si no, se crea al final.
   * - Partida ya presente en esa fase (misma `IdpptoFaseCategoria`) → se omite (no duplica).
   * - Las partidas nuevas copian también sus ítems.
   * - Por defecto elimina la plantilla origen al terminar.
   */
  async fusionar(idDestino: string, dto: FusionarPlantillaDto): Promise<FusionarPlantillaResultDto> {
    if (idDestino === dto.IdPlantillaOrigen) {
      throw new BadRequestException('No se puede fusionar una plantilla consigo misma');
    }
    const destino = await this.getCompleta(idDestino);
    const origen = await this.getCompleta(dto.IdPlantillaOrigen);
    const eliminarOrigen = dto.EliminarOrigen ?? true;
    const stamp = Date.now();

    return this.db.transaction(async (tx) => {
      const orm = tx.orm.public;
      const idDestinoVarchar = toVarchar(idDestino);

      const faseDestinoPorMaestra = new Map<string, string>();
      const catsPresentes = new Set<string>();
      let siguienteOrden = 0;
      for (const f of destino.fases) {
        if (!faseDestinoPorMaestra.has(f.IdpptoFase)) faseDestinoPorMaestra.set(f.IdpptoFase, f.IdPlantillaFase);
        for (const c of f.categorias ?? []) catsPresentes.add(`${f.IdPlantillaFase}|${c.IdpptoFaseCategoria}`);
        siguienteOrden = Math.max(siguienteOrden, (f.Orden ?? 0) + 1);
      }

      let fasesAgregadas = 0;
      let categoriasAgregadas = 0;
      let categoriasOmitidas = 0;

      for (const [i, fase] of origen.fases.entries()) {
        let codigoFase = faseDestinoPorMaestra.get(fase.IdpptoFase);
        if (!codigoFase) {
          codigoFase = `TPLF-${stamp}-${i}`;
          await orm.ppto_Plantillas_Fases.create({
            IdPlantillaFase: toVarchar(codigoFase),
            IdPlantilla: idDestinoVarchar,
            IdpptoFase: toVarchar(fase.IdpptoFase),
            Orden: siguienteOrden++,
          });
          faseDestinoPorMaestra.set(fase.IdpptoFase, codigoFase);
          fasesAgregadas++;
        }

        for (const cat of fase.categorias ?? []) {
          const clave = `${codigoFase}|${cat.IdpptoFaseCategoria}`;
          if (catsPresentes.has(clave)) {
            categoriasOmitidas++;
            continue;
          }
          const nueva = await orm.ppto_Plantillas_Categorias.create({
            IdPlantillaFase: toVarchar(codigoFase),
            IdpptoFaseCategoria: toVarchar(cat.IdpptoFaseCategoria),
            CostoReferencial: cat.CostoReferencial !== undefined ? toDecimalString(cat.CostoReferencial) : null,
            id_categoria: cat.id_categoria ?? null,
          } as any);
          catsPresentes.add(clave);
          categoriasAgregadas++;

          const items = await orm.ppto_Plantillas_Items
            .where((it: any) => it.id_plantilla_categoria.eq(cat.id))
            .orderBy((it: any) => it.Orden.asc())
            .all();
          for (const it of items) {
            await orm.ppto_Plantillas_Items.create({
              id_plantilla_categoria: nueva.id,
              id_producto: it.id_producto,
              id_unidad_medida: it.id_unidad_medida,
              Item: it.Item,
              Cantidad: it.Cantidad,
              CostoUnitario: it.CostoUnitario,
              PrecioVenta: it.PrecioVenta,
              CostoTotal: it.CostoTotal,
              VentaTotal: it.VentaTotal,
              Orden: it.Orden,
              Acotacion: it.Acotacion,
              Subtitulo: it.Subtitulo,
            } as any);
          }
        }
      }

      if (eliminarOrigen) {
        await orm.ppto_Plantillas.where({ IdPlantilla: toVarchar(dto.IdPlantillaOrigen) }).delete();
      }
      return { success: true, fasesAgregadas, categoriasAgregadas, categoriasOmitidas, origenEliminado: eliminarOrigen };
    });
  }

  async deletePlantilla(idPlantilla: string): Promise<{ success: boolean }> {
    const plantilla = await this.db.orm.public.ppto_Plantillas.first({ IdPlantilla: toVarchar(idPlantilla) });
    if (!plantilla) throw new NotFoundException('Plantilla no encontrada');
    await this.db.orm.public.ppto_Plantillas.where({ IdPlantilla: toVarchar(idPlantilla) }).delete();
    return { success: true };
  }

  private async enriquecerListado(plantillas: any[]): Promise<PlantillaResponseDto[]> {
    if (plantillas.length === 0) return [];
    const q = sqlTag(this.sql);
    const fasesRows = await q.rows<{ id_plantilla: string; id_ppto_fase: string; categorias: number }>({
      id_plantilla: T,
      id_ppto_fase: T,
      categorias: I,
    })`
      SELECT f."IdPlantilla"::text AS id_plantilla,
             f."IdpptoFase"::text AS id_ppto_fase,
             (SELECT count(*)::int FROM "ppto_Plantillas_Categorias" c WHERE c."IdPlantillaFase" = f."IdPlantillaFase") AS categorias
        FROM "ppto_Plantillas_Fases" f
       ORDER BY f."Orden", f.id`;

    const fasesPorPlantilla = new Map<string, { IdpptoFase: string; categorias: number }[]>();
    for (const f of fasesRows) {
      const lista = fasesPorPlantilla.get(f.id_plantilla) ?? [];
      lista.push({ IdpptoFase: f.id_ppto_fase, categorias: f.categorias });
      fasesPorPlantilla.set(f.id_plantilla, lista);
    }

    return plantillas.map((p: any) => {
      const fases = fasesPorPlantilla.get(p.IdPlantilla as string) ?? [];
      const totalCategorias = fases.reduce((acc, f) => acc + f.categorias, 0);
      return {
        ...this.mapToResponse(p),
        totalFases: fases.length,
        totalCategorias,
        esResumenCategorias: esPlantillaResumenCategorias(fases),
      };
    });
  }

  private mapToResponse(p: any): PlantillaResponseDto {
    return {
      id: p.id,
      IdPlantilla: p.IdPlantilla as string,
      Nombre: p.Nombre as string,
      Descripcion: p.Descripcion as string | undefined,
      Activo: p.Activo,
      FechaCreacion: p.FechaCreacion?.toString() as string,
    };
  }

}
