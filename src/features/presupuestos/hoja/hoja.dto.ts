import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsDefined, IsInt, IsNumber, IsPositive, IsString, MaxLength, Min, ValidateIf, ValidateNested } from 'class-validator';
import { ReprorrateoResponseDto } from '../cotizaciones-ppto/reprorrateo.dto.js';
import { PresupuestoMetaResponseDto } from '../presupuesto-meta/presupuesto-meta.dto.js';
import { PU_META_MINIMO } from '../shared/costos-meta.js';
import { ACOTACION_MAXIMA, SUBTITULO_MAXIMO } from '../shared/textos-item.js';

export const CAMBIOS_MAXIMOS = 2000;

/** Ausente = no se toca. Solo los campos que se pueden vaciar admiten `null`. */
const siViene = () => ValidateIf((_o, valor) => valor !== undefined);
const siNoEsNulo = () => ValidateIf((_o, valor) => valor !== undefined && valor !== null);

// ─── Request ──────────────────────────────────────────────────────────────────

/** Lo que la hoja mostraba antes del cambio. Solo se compara con lo guardado, así que no se le exigen mínimos ni decimales. */
export class ValoresAnterioresHojaDto {
  @ApiPropertyOptional() @siViene() @IsNumber() Cantidad?: number;
  @ApiPropertyOptional() @siViene() @IsNumber() CostoUnitario?: number;
  @ApiPropertyOptional({ nullable: true, type: Number }) @siNoEsNulo() @IsNumber() CostoUnitarioMeta?: number | null;
  @ApiPropertyOptional({ nullable: true, type: Number }) @siNoEsNulo() @IsNumber() CostoUnitarioBaseMod?: number | null;
  @ApiPropertyOptional({ nullable: true, type: String }) @siNoEsNulo() @IsString() Acotacion?: string | null;
  @ApiPropertyOptional({ nullable: true, type: String }) @siNoEsNulo() @IsString() Subtitulo?: string | null;
}

export class CambioHojaDto {
  @ApiProperty({ example: 501, description: '`ppto_DetalleItems.id`' })
  @IsInt()
  @IsPositive()
  id: number;

  @ApiProperty({ type: () => ValoresAnterioresHojaDto, description: 'Valor que mostraba la hoja en cada campo que se envía' })
  @IsDefined()
  @ValidateNested()
  @Type(() => ValoresAnterioresHojaDto)
  antes: ValoresAnterioresHojaDto;

  @ApiPropertyOptional({ example: 12, description: 'No se admite en un ítem con hoja de metrados' })
  @siViene()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  Cantidad?: number;

  @ApiPropertyOptional({ example: 18.5, description: 'Precio unitario Base' })
  @siViene()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  CostoUnitario?: number;

  @ApiPropertyOptional({ nullable: true, type: Number, description: `Precio unitario Meta (mínimo ${PU_META_MINIMO}); null = igual al Base` })
  @siNoEsNulo()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(PU_META_MINIMO)
  CostoUnitarioMeta?: number | null;

  @ApiPropertyOptional({ nullable: true, type: Number, description: `P.U. Base modificado, solo del Meta (mínimo ${PU_META_MINIMO}); null lo quita` })
  @siNoEsNulo()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(PU_META_MINIMO)
  CostoUnitarioBaseMod?: number | null;

  @ApiPropertyOptional({ nullable: true, type: String, example: 'SOLO RETIRO' })
  @siNoEsNulo()
  @IsString()
  @MaxLength(ACOTACION_MAXIMA)
  Acotacion?: string | null;

  @ApiPropertyOptional({ nullable: true, type: String, example: 'ZAPATA', description: 'Título que agrupa a los ítems seguidos que lo comparten' })
  @siNoEsNulo()
  @IsString()
  @MaxLength(SUBTITULO_MAXIMO)
  Subtitulo?: string | null;
}

/** Solo las celdas cambiadas: los ítems y campos que no vienen no cambian, y nunca se borra nada. */
export class GuardarHojaDto {
  @ApiProperty({ type: () => [CambioHojaDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(CAMBIOS_MAXIMOS)
  @ValidateNested({ each: true })
  @Type(() => CambioHojaDto)
  cambios: CambioHojaDto[];
}

// ─── Response ─────────────────────────────────────────────────────────────────

/** El presupuesto completo ya guardado, como en `GET presupuestos/:idOrCode/meta`. */
export class HojaGuardadaResponseDto extends PresupuestoMetaResponseDto {
  @ApiProperty({ description: 'Ítems que realmente cambiaron' }) guardados: number;
  @ApiProperty({ type: () => ReprorrateoResponseDto, description: 'Lo que pasó con las cotizaciones de los paquetes al cambiar precios Meta' })
  reprorrateo: ReprorrateoResponseDto;
}
