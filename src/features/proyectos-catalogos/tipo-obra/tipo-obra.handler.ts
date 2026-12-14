import { ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { throwIfUniqueViolation } from '../../../platform/db/pg-errors.js';
import { toVarchar } from '../../../platform/db/varchar-helpers.js';
import { DB, type Database } from '../../../prisma/prisma.module.js';
import type { CreateTipoObraDto, TipoObraDto, UpdateTipoObraDto } from './tipo-obra.dto.js';

/**
 * Tipos de obra (plan 19, RN-06): la clase de trabajo (obra, reforzamiento, implementación). Es otro dato que el tipo de
 * proyecto, que define los planos.
 */
@Injectable()
export class TipoObraHandler {
  constructor(@Inject(DB) private readonly db: Database) {}

  async list(soloActivos = false): Promise<TipoObraDto[]> {
    const orm = this.db.orm.public;
    const filas = await (soloActivos ? orm.tipo_obra.where({ activo: true }) : orm.tipo_obra).all();
    return [...filas].sort((a, b) => a.orden - b.orden || a.id - b.id).map(aDto);
  }

  async get(id: number): Promise<TipoObraDto> {
    const fila = await this.db.orm.public.tipo_obra.first({ id });
    if (!fila) throw new NotFoundException(`Tipo de obra ${id} no encontrado`);
    return aDto(fila);
  }

  async create(dto: CreateTipoObraDto): Promise<TipoObraDto> {
    try {
      const fila = await this.db.orm.public.tipo_obra.create({ nombre: toVarchar<80>(dto.nombre), ...(dto.orden !== undefined ? { orden: dto.orden } : {}) });
      return aDto(fila);
    } catch (e) {
      throwIfUniqueViolation(e, `El tipo de obra «${dto.nombre}» ya existe`);
      throw e;
    }
  }

  async update(id: number, dto: UpdateTipoObraDto): Promise<TipoObraDto> {
    await this.get(id);
    try {
      await this.db.orm.public.tipo_obra.where({ id }).update({
        ...(dto.nombre !== undefined ? { nombre: toVarchar<80>(dto.nombre) } : {}),
        ...(dto.activo !== undefined ? { activo: dto.activo } : {}),
        ...(dto.orden !== undefined ? { orden: dto.orden } : {}),
      });
    } catch (e) {
      throwIfUniqueViolation(e, `El tipo de obra «${dto.nombre}» ya existe`);
      throw e;
    }
    return this.get(id);
  }

  async remove(id: number): Promise<{ deleted: boolean; id: number }> {
    await this.get(id);
    const enUso = await this.db.orm.public.CentroCostos.first({ id_tipo_obra: id });
    if (enUso) throw new ConflictException('Hay centros de costo de este tipo: desactívelo en lugar de eliminarlo');
    await this.db.orm.public.tipo_obra.where({ id }).delete();
    return { deleted: true, id };
  }
}

const aDto = (t: { id: number; nombre: unknown; activo: boolean; orden: number }): TipoObraDto => ({
  id: t.id,
  nombre: String(t.nombre),
  activo: t.activo,
  orden: t.orden,
});
