import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { ArrayMinSize, IsArray, IsInt, IsNumber, IsOptional, IsPositive, Max, Min, ValidateIf, ValidateNested } from 'class-validator';
import { PORCENTAJE_MAXIMO, PORCENTAJE_MINIMO, PU_META_MINIMO } from '../shared/costos-meta.js';

// ─── Request ──────────────────────────────────────────────────────────────────

/** Precio Meta de un ítem de la subfase. `null` = el ítem vuelve a valer su Base. */
export class ItemMetaDto {
  @ApiProperty({ example: 501, description: 'Ítem de la subfase (`ppto_DetalleItems.id`)' })
  @Type(() => Number)
  @IsInt()
  @IsPositive()
  id: number;

  @ApiProperty({ example: 315, nullable: true, type: Number, description: `Precio unitario Meta (mínimo ${PU_META_MINIMO}); null = igual al Base` })
  @ValidateIf((o: ItemMetaDto) => o.CostoUnitarioMeta !== null)
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(PU_META_MINIMO)
  CostoUnitarioMeta: number | null;

  @ApiPropertyOptional({ example: 561.6, nullable: true, type: Number, description: `P.U. Base modificado (solo el Meta; mínimo ${PU_META_MINIMO}); null lo quita; si no viene, no cambia` })
  @IsOptional()
  @ValidateIf((o: ItemMetaDto) => o.CostoUnitarioBaseMod !== null)
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(PU_META_MINIMO)
  CostoUnitarioBaseMod?: number | null;
}

/** Precios Meta de ítems de una subfase. Los ítems que no vienen **no cambian** (no se borra nada). */
export class SyncItemsMetaDto {
  @ApiProperty({ type: () => [ItemMetaDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => ItemMetaDto)
  items: ItemMetaDto[];
}

export class AjusteMetaDto {
  @ApiProperty({ example: 50, description: `% sobre el precio Base de cada ítem (50 = +50 %, -10 = -10 %); de ${PORCENTAJE_MINIMO} a ${PORCENTAJE_MAXIMO}` })
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(PORCENTAJE_MINIMO)
  @Max(PORCENTAJE_MAXIMO)
  porcentaje: number;
}

/** Monto Meta escrito a mano de una subfase **sin ítems**. */
export class MetaSubfaseDto {
  @ApiProperty({ example: 900, nullable: true, type: Number, description: 'Monto Meta de la subfase; null = igual al Base' })
  @ValidateIf((o: MetaSubfaseDto) => o.CostoDirectoMeta !== null)
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  CostoDirectoMeta: number | null;
}

// ─── Response ─────────────────────────────────────────────────────────────────

export class MetaItemDto {
  @ApiProperty() id: number;
  @ApiPropertyOptional({ nullable: true, type: String, example: '1.01' }) numero: string | null;
  @ApiProperty() codigo: string;
  @ApiProperty() descripcion: string;
  @ApiProperty({ example: 'M3' }) unidad: string;
  @ApiProperty({ example: '12.50' }) cantidad: string;
  @ApiProperty({ example: '350.00', description: 'Precio unitario Base' }) pu_base: string;
  @ApiPropertyOptional({ nullable: true, type: String, example: '561.60', description: 'P.U. Base modificado (punto de partida del Ajuste %); null = se parte del Base' }) pu_base_mod: string | null;
  @ApiProperty({ example: '315.00', description: 'Precio unitario Meta efectivo (el propio o, si no tiene, el Base)' }) pu_meta: string;
  @ApiProperty({ description: 'El ítem tiene un precio Meta propio (false = vale lo mismo que el Base)' }) pu_meta_propio: boolean;
  @ApiProperty({ example: '4375.00' }) total_base: string;
  @ApiProperty({ example: '3937.50' }) total_meta: string;
  @ApiPropertyOptional({ nullable: true, type: String, description: 'Categoría del producto o servicio del ítem' }) categoria: string | null;
  @ApiProperty({ description: 'Su cantidad es el total de su hoja de metrados y no se escribe a mano (plan 21)' }) tiene_metrado: boolean;
  @ApiPropertyOptional({ nullable: true, type: String, description: 'Nota interna de la partida (plan 22): no va en lo que recibe el contratista' }) acotacion: string | null;
  @ApiPropertyOptional({ nullable: true, type: String, description: 'Título que agrupa a los ítems seguidos que lo comparten (plan 22)' }) subtitulo: string | null;
}

export class MetaSubfaseNodoDto {
  @ApiProperty({ description: '`ppto_DetalleFasesCate.id`' }) id: number;
  @ApiProperty() nombre: string;
  @ApiProperty({ example: '4375.00' }) base: string;
  @ApiProperty({ example: '3937.50', description: 'Con ítems, la suma de su Meta; sin ítems, su monto Meta a mano o, si no tiene, su Base' }) meta: string;
  @ApiProperty({ description: 'La subfase no tiene ítems y su Meta es un monto escrito a mano' }) meta_manual: boolean;
  @ApiProperty({ description: 'Cotizaciones de proveedores registradas en la subfase' }) cotizaciones: number;
  @ApiProperty({ type: () => [MetaItemDto] }) items: MetaItemDto[];
}

export class MetaFaseDto {
  @ApiProperty({ description: '`ppto_DetalleFases.id`' }) id: number;
  @ApiProperty() nombre: string;
  @ApiProperty({ example: '120000.00' }) base: string;
  @ApiProperty({ example: '104500.00' }) meta: string;
  @ApiProperty({ type: () => [MetaSubfaseNodoDto] }) subfases: MetaSubfaseNodoDto[];
}

export class MetaTotalesDto {
  @ApiProperty({ example: '120000.00' }) base: string;
  @ApiProperty({ example: '104500.00' }) meta: string;
  @ApiProperty({ example: '-15500.00', description: 'Meta − Base (negativa = el Meta es más barato)' }) diferencia: string;
  @ApiPropertyOptional({ nullable: true, type: String, example: '-12.92', description: '% del Meta sobre el Base; null si el Base es 0' }) diferencia_pct: string | null;
}

export class PresupuestoMetaResponseDto {
  @ApiProperty() id: number;
  @ApiPropertyOptional({ nullable: true, type: String, example: 'PPTO-2026-014' }) id_presupuesto: string | null;
  @ApiProperty({ example: 'EN_DESARROLLO' }) estado_ppto: string;
  @ApiProperty({ description: 'El Meta se puede editar (el presupuesto está en desarrollo, en revisión u observado)' }) editable: boolean;
  @ApiProperty({ type: () => MetaTotalesDto }) totales: MetaTotalesDto;
  @ApiProperty({ type: () => [MetaFaseDto] }) fases: MetaFaseDto[];
}

// ─── Meta vs Adjudicado ───────────────────────────────────────────────────────

export class AdjudicadoItemDto {
  @ApiProperty() id: number;
  @ApiPropertyOptional({ nullable: true, type: String, example: '1.01' }) numero: string | null;
  @ApiProperty() descripcion: string;
  @ApiProperty({ example: 'M3' }) unidad: string;
  @ApiProperty({ example: '12.50' }) cantidad: string;
  @ApiProperty({ example: '315.00' }) pu_meta: string;
  @ApiProperty({ example: '3937.50' }) total_meta: string;
  @ApiProperty({ description: 'El ítem ya tiene proveedor ganador y su precio en soles' }) adjudicado: boolean;
  @ApiProperty({ description: 'Tiene ganador en otra moneda y no hay tipo de cambio: cuenta como pendiente' }) sin_tipo_cambio: boolean;
  @ApiPropertyOptional({ nullable: true, type: String, description: 'Precio unitario adjudicado sin IGV' }) pu_adjudicado: string | null;
  @ApiPropertyOptional({ nullable: true, type: String }) total_adjudicado: string | null;
  @ApiPropertyOptional({ nullable: true, type: String, description: 'Adjudicado − Meta (negativa = se adjudicó por debajo del Meta)' }) diferencia: string | null;
  @ApiPropertyOptional({ nullable: true, type: String }) proveedor: string | null;
}

export class AdjudicadoSubfaseDto {
  @ApiProperty() id: number;
  @ApiProperty() nombre: string;
  @ApiProperty({ example: '3937.50', description: 'Meta de toda la subfase' }) meta: string;
  @ApiProperty({ example: '3500.00', description: 'Suma de lo adjudicado (sin IGV)' }) adjudicado: string;
  @ApiProperty({ example: '3937.50', description: 'Meta de los ítems ya adjudicados (base de la comparación)' }) meta_adjudicado: string;
  @ApiProperty({ example: '-437.50', description: 'Adjudicado − Meta de lo adjudicado' }) diferencia: string;
  @ApiProperty({ example: '0.00', description: 'Meta de los ítems con cantidad que aún no tienen ganador' }) pendiente: string;
  @ApiProperty({ type: () => [String], description: 'Proveedores ganadores de la subfase' }) proveedores: string[];
  @ApiProperty({ type: () => [AdjudicadoItemDto] }) items: AdjudicadoItemDto[];
}

export class AdjudicadoFaseDto {
  @ApiProperty() id: number;
  @ApiProperty() nombre: string;
  @ApiProperty() meta: string;
  @ApiProperty() adjudicado: string;
  @ApiProperty() meta_adjudicado: string;
  @ApiProperty() diferencia: string;
  @ApiProperty() pendiente: string;
  @ApiProperty({ type: () => [AdjudicadoSubfaseDto] }) subfases: AdjudicadoSubfaseDto[];
}

export class AdjudicadoTotalesDto {
  @ApiProperty({ example: '120000.00' }) meta: string;
  @ApiProperty({ example: '90000.00' }) adjudicado: string;
  @ApiProperty({ example: '92000.00' }) meta_adjudicado: string;
  @ApiProperty({ example: '-2000.00' }) diferencia: string;
  @ApiPropertyOptional({ nullable: true, type: String, example: '-2.17' }) diferencia_pct: string | null;
  @ApiProperty({ example: '28000.00', description: 'Meta aún sin adjudicar' }) pendiente: string;
}

export class PresupuestoMetaAdjudicadoResponseDto {
  @ApiProperty() id: number;
  @ApiPropertyOptional({ nullable: true, type: String, example: 'PPTO-2026-014' }) id_presupuesto: string | null;
  @ApiProperty({ example: 'APROBADO' }) estado_ppto: string;
  @ApiProperty({ type: () => AdjudicadoTotalesDto }) totales: AdjudicadoTotalesDto;
  @ApiProperty({ description: 'Ítems con ganador en otra moneda que no se pudieron convertir' }) items_sin_tipo_cambio: number;
  @ApiProperty({ type: () => [AdjudicadoFaseDto] }) fases: AdjudicadoFaseDto[];
}
