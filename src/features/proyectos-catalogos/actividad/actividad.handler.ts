import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { throwIfUniqueViolation } from '../../../platform/db/pg-errors.js';
import { toVarchar } from '../../../platform/db/varchar-helpers.js';
import { DB, type Database } from '../../../prisma/prisma.module.js';
import { CODIGO_OTROS } from '../../operaciones-obra/shared/avances-actividad.js';
import type { ActividadDto, CreateActividadDto, EquivalenciaDto, UpdateActividadDto } from './actividad.dto.js';

/**
 * Catálogo de actividades del avance de Operaciones y su tabla de equivalencias con las categorías de paquete (plan 20, RN-23 a RN-25 y
 * RN-31). «Otros» recibe todo paquete sin equivalencia: no se desactiva ni se elimina.
 */
@Injectable()
export class ActividadHandler {
  constructor(@Inject(DB) private readonly db: Database) {}

  async list(): Promise<ActividadDto[]> {
    const orm = this.db.orm.public;
    const [actividades, equivalencias, generales] = await Promise.all([orm.actividad_operacion.all(), orm.actividad_equivalencia.all(), orm.actividad_paquete_general.all()]);
    return [...actividades]
      .sort((a, b) => a.orden - b.orden || a.id - b.id)
      .map((a) => ({
        id: a.id,
        codigo: String(a.codigo),
        nombre: String(a.nombre),
        de_terceros: a.de_terceros,
        de_cuadro: a.de_cuadro,
        orden: a.orden,
        activo: a.activo,
        categorias: equivalencias.filter((e) => e.id_actividad === a.id).map((e) => e.id_categoria),
        categorias_generales: generales.filter((g) => g.id_actividad === a.id).map((g) => g.id_categoria),
      }));
  }

  private async obtener(id: number): Promise<ActividadDto> {
    const a = (await this.list()).find((x) => x.id === id);
    if (!a) throw new NotFoundException(`Actividad ${id} no encontrada`);
    return a;
  }

  async create(dto: CreateActividadDto): Promise<ActividadDto> {
    const orm = this.db.orm.public;
    let creada;
    try {
      const orden = dto.orden ?? Math.max(0, ...(await orm.actividad_operacion.all()).map((a) => a.orden)) + 1;
      creada = await orm.actividad_operacion.create({
        codigo: toVarchar<30>(dto.codigo),
        nombre: toVarchar<80>(dto.nombre),
        de_terceros: dto.de_terceros ?? false,
        orden,
      });
    } catch (e) {
      throwIfUniqueViolation(e, `Ya existe una actividad con el código «${dto.codigo}»`);
      throw e;
    }
    return await this.obtener(creada.id);
  }

  async update(id: number, dto: UpdateActividadDto): Promise<ActividadDto> {
    const actual = await this.obtener(id);
    if (dto.activo === false && actual.codigo === CODIGO_OTROS) throw new ConflictException('«Otros» recibe los paquetes sin equivalencia: no se puede desactivar');
    await this.db.orm.public.actividad_operacion.where({ id }).update({
      ...(dto.nombre !== undefined ? { nombre: toVarchar<80>(dto.nombre) } : {}),
      ...(dto.de_terceros !== undefined ? { de_terceros: dto.de_terceros } : {}),
      ...(dto.activo !== undefined ? { activo: dto.activo } : {}),
      ...(dto.orden !== undefined ? { orden: dto.orden } : {}),
    });
    return await this.obtener(id);
  }

  async remove(id: number): Promise<{ deleted: boolean; id: number }> {
    const orm = this.db.orm.public;
    const actual = await this.obtener(id);
    if (actual.codigo === CODIGO_OTROS) throw new ConflictException('«Otros» recibe los paquetes sin equivalencia: no se puede eliminar');
    if (actual.de_cuadro) throw new ConflictException('Es una de las 13 actividades del cuadro: desactívela en lugar de eliminarla');
    const [enObra, enPaquete] = await Promise.all([orm.obra_actividad.first({ id_actividad: id }), orm.obra_paquete_actividad.first({ id_actividad: id })]);
    if (enObra || enPaquete) throw new ConflictException('Hay obras que usan esta actividad: desactívela en lugar de eliminarla');
    await this.db.transaction(async (tx) => {
      await tx.orm.public.actividad_equivalencia.where({ id_actividad: id }).delete();
      await tx.orm.public.actividad_paquete_general.where({ id_actividad: id }).delete();
      await tx.orm.public.actividad_operacion.where({ id }).delete();
    });
    return { deleted: true, id };
  }

  /** Cada categoría activa con su actividad; las que no tienen caen en «Otros» (`definida = false`). */
  async equivalencias(): Promise<EquivalenciaDto[]> {
    const orm = this.db.orm.public;
    const [categorias, equivalencias, actividades] = await Promise.all([orm.categoria.where({ estado: true }).all(), orm.actividad_equivalencia.all(), orm.actividad_operacion.all()]);
    const otros = actividades.find((a) => a.codigo === CODIGO_OTROS)?.id;
    if (otros === undefined) throw new ConflictException('Falta la actividad «Otros» en el catálogo');
    const de = new Map(equivalencias.map((e) => [e.id_categoria, e.id_actividad]));
    return [...categorias]
      .sort((a, b) => String(a.codigo).localeCompare(String(b.codigo)))
      .map((c) => ({ id_categoria: c.id, codigo: String(c.codigo), descripcion: c.descripcion ?? null, id_actividad: de.get(c.id) ?? otros, definida: de.has(c.id) }));
  }

  async asignarEquivalencia(idCategoria: number, idActividad: number): Promise<EquivalenciaDto> {
    const orm = this.db.orm.public;
    if (!(await orm.categoria.first({ id: idCategoria }))) throw new NotFoundException(`Categoría ${idCategoria} no encontrada`);
    const actividad = await orm.actividad_operacion.first({ id: idActividad });
    if (!actividad) throw new BadRequestException(`La actividad ${idActividad} no existe`);
    if (!actividad.activo) throw new ConflictException('La actividad está desactivada');
    const fila = await orm.actividad_equivalencia.first({ id_categoria: idCategoria });
    if (fila) await orm.actividad_equivalencia.where({ id: fila.id }).update({ id_actividad: idActividad });
    else await orm.actividad_equivalencia.create({ id_categoria: idCategoria, id_actividad: idActividad });
    return (await this.equivalencias()).find((e) => e.id_categoria === idCategoria) as EquivalenciaDto;
  }

  async quitarEquivalencia(idCategoria: number): Promise<{ deleted: boolean; id_categoria: number }> {
    await this.db.orm.public.actividad_equivalencia.where({ id_categoria: idCategoria }).delete();
    return { deleted: true, id_categoria: idCategoria };
  }

  async asignarGenerales(id: number, idsCategoria: number[]): Promise<ActividadDto> {
    await this.obtener(id);
    const orm = this.db.orm.public;
    const ids = [...new Set(idsCategoria)];
    if (ids.length > 0) {
      const existentes = new Set((await orm.categoria.where((c) => c.id.in(ids)).all()).map((c) => c.id));
      const falta = ids.find((x) => !existentes.has(x));
      if (falta !== undefined) throw new BadRequestException(`La categoría ${falta} no existe`);
    }
    await this.db.transaction(async (tx) => {
      const t = tx.orm.public;
      await t.actividad_paquete_general.where({ id_actividad: id }).delete();
      for (const idCategoria of ids) await t.actividad_paquete_general.create({ id_actividad: id, id_categoria: idCategoria });
    });
    return await this.obtener(id);
  }
}
