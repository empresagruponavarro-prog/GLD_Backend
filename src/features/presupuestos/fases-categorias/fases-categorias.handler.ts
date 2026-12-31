import { ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { and } from '@prisma/orm-postgres/orm-client';
import { pageParams, toPaginated, type Paginated } from '../../../platform/db/pagination.js';
import { throwIfForeignKeyViolation, throwIfUniqueViolation } from '../../../platform/db/pg-errors.js';
import { DB, type Database } from '../../../prisma/prisma.module.js';
import { toVarchar, type Varchar255 } from '../../../platform/db/varchar-helpers.js';
import {
  CreatePptoFaseCategoriaDto,
  ListPptoFaseCategoriaQueryDto,
  PptoFaseCategoriaResponseDto,
  UpdatePptoFaseCategoriaDto,
} from './fases-categorias.dto.js';

@Injectable()
export class PptoFasesCategoriasHandler {
  constructor(@Inject(DB) private readonly db: Database) {}

  async list(query: ListPptoFaseCategoriaQueryDto): Promise<Paginated<PptoFaseCategoriaResponseDto>> {
    const { page, pageSize, offset } = pageParams(query);
    const base = this.db.orm.public.ppto_FasesCategorias.orderBy((fc) => fc.id.asc());
    const collection = hasFilters(query)
      ? base.where((fc) =>
          and(
            ...(query.IdpptoFaseCategoria ? [fc.IdpptoFaseCategoria.ilike(`%${query.IdpptoFaseCategoria}%`)] : []),
            ...(query.IdpptoFase ? [fc.IdpptoFase.eq(toVarchar(query.IdpptoFase))] : []),
            ...(query.Descripcion ? [fc.Descripcion.ilike(`%${query.Descripcion}%`)] : []),
          ),
        )
      : base;

    const [total, data] = await Promise.all([
      collection.aggregate((agg) => ({ total: agg.count() })),
      collection.limit(pageSize).offset(offset).all(),
    ]);

    return toPaginated(data as PptoFaseCategoriaResponseDto[], total.total, page, pageSize);
  }

  async getById(idOrCode: string | number): Promise<PptoFaseCategoriaResponseDto> {
    const numId = Number(idOrCode);
    const row = isNaN(numId)
      ? await this.db.orm.public.ppto_FasesCategorias.first({ IdpptoFaseCategoria: toVarchar(String(idOrCode)) })
      : await this.db.orm.public.ppto_FasesCategorias.first({ id: numId });

    if (!row) throw new NotFoundException(`Categoría de fase "${idOrCode}" no encontrada`);
    return row as PptoFaseCategoriaResponseDto;
  }

  /** Siguiente código automático de subpartida: SUB-0001, SUB-0002… (los códigos de otro formato no cuentan). */
  private async siguienteCodigo(): Promise<string> {
    const filas = await this.db.orm.public.ppto_FasesCategorias.where((f) => f.IdpptoFaseCategoria.ilike('SUB-%')).all();
    const mayor = filas.reduce((m, f) => {
      const n = /^SUB-(\d+)$/i.exec(f.IdpptoFaseCategoria ?? '');
      return n ? Math.max(m, Number(n[1])) : m;
    }, 0);
    return `SUB-${String(mayor + 1).padStart(4, '0')}`;
  }

  async create(dto: CreatePptoFaseCategoriaDto): Promise<PptoFaseCategoriaResponseDto> {
    const escrito = dto.IdpptoFaseCategoria?.trim();
    // Con código generado, si dos personas crean a la vez y chocan, se vuelve a intentar con el siguiente.
    for (let intento = 0; ; intento++) {
      try {
        return await this.insertar(dto, escrito || (await this.siguienteCodigo()));
      } catch (e) {
        if (escrito || !(e instanceof ConflictException) || intento >= 3) throw e;
      }
    }
  }

  private async insertar(dto: CreatePptoFaseCategoriaDto, codigo: string): Promise<PptoFaseCategoriaResponseDto> {
    try {
      const created = await this.db.orm.public.ppto_FasesCategorias.create({
        IdpptoFaseCategoria: toVarchar(codigo),
        IdpptoFase: toVarchar(dto.IdpptoFase),
        Descripcion: toVarchar(dto.Descripcion),
      });
      return created as PptoFaseCategoriaResponseDto;
    } catch (error) {
      throwIfUniqueViolation(error, `El IdpptoFaseCategoria "${codigo}" ya existe`);
      throwIfForeignKeyViolation(error, 'La partida seleccionada no existe');
      throw error;
    }
  }

  async update(idOrCode: string | number, dto: UpdatePptoFaseCategoriaDto): Promise<PptoFaseCategoriaResponseDto> {
    const numId = Number(idOrCode);
    const current = isNaN(numId)
      ? await this.db.orm.public.ppto_FasesCategorias.first({ IdpptoFaseCategoria: toVarchar(String(idOrCode)) })
      : await this.db.orm.public.ppto_FasesCategorias.first({ id: numId });
    if (!current) throw new NotFoundException(`Categoría "${idOrCode}" no encontrada`);
    const id = current.id;
    const data: {
      IdpptoFaseCategoria?: Varchar255;
      IdpptoFase?: Varchar255;
      Descripcion?: Varchar255;
    } = {};
    if (dto.IdpptoFaseCategoria !== undefined) data.IdpptoFaseCategoria = toVarchar(dto.IdpptoFaseCategoria);
    if (dto.IdpptoFase !== undefined) data.IdpptoFase = toVarchar(dto.IdpptoFase);
    if (dto.Descripcion !== undefined) data.Descripcion = toVarchar(dto.Descripcion);

    try {
      const row = await this.db.orm.public.ppto_FasesCategorias.where({ id }).update(data);
      if (!row) throw new NotFoundException(`Categoría ${id} no encontrada`);
      return row as PptoFaseCategoriaResponseDto;
    } catch (error) {
      throwIfUniqueViolation(error, `El IdpptoFaseCategoria ya existe`);
      throwIfForeignKeyViolation(error, 'La partida seleccionada no existe');
      throw error;
    }
  }

  async remove(idOrCode: string | number): Promise<{ deleted: boolean; id: number; code: string | null }> {
    const numId = Number(idOrCode);
    const current = isNaN(numId)
      ? await this.db.orm.public.ppto_FasesCategorias.first({ IdpptoFaseCategoria: toVarchar(String(idOrCode)) })
      : await this.db.orm.public.ppto_FasesCategorias.first({ id: numId });
    if (!current) throw new NotFoundException(`Categoría "${idOrCode}" no encontrada`);
    try {
      await this.db.orm.public.ppto_FasesCategorias.where({ id: current.id }).delete();
      return { deleted: true, id: current.id, code: current.IdpptoFaseCategoria };
    } catch (error) {
      throwIfForeignKeyViolation(error, 'No se puede eliminar la subpartida porque está en uso');
      throw error;
    }
  }
}

function hasFilters(query: ListPptoFaseCategoriaQueryDto): boolean {
  return query.IdpptoFaseCategoria !== undefined || query.IdpptoFase !== undefined || query.Descripcion !== undefined;
}
