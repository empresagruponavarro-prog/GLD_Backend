import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsIn, IsInt, IsNumber, IsOptional, IsString, Matches, Max, MaxLength, Min, MinLength } from 'class-validator';
import { SinMayusculasCampo } from '../../../platform/http/sin-mayusculas.decorator.js';

export const BLOQUES = ['DIRECTO', 'INDIRECTO', 'GG_FIJO', 'GG_VARIABLE'] as const;
export const FORMAS = ['OBRA', 'COMUN', 'PERSONA'] as const;
export const TIPOS_REGLA = ['PRODUCTO', 'CATEGORIA', 'PROVEEDOR', 'CENTRO_COSTO', 'CLASE_DOCUMENTO'] as const;
/** Clases de documento que admite una regla de «tipo de documento» (`clase_documento_origen`). */
export const CLASES_DOCUMENTO = [
  'ORDEN_COMPRA',
  'ORDEN_SERVICIO',
  'PLANILLA_PERSONAL',
  'PLANILLA_OBRA',
  'CAJA_CHICA',
  // Gastos del fondo fijo de una obra (plan 19): no es un documento, así los marca Gerencia al leerlos.
  'FONDO_FIJO',
  'GASTO_FINANCIERO',
  'PAGO_SERVICIO',
  'OTRO',
] as const;

export class CreateRubroDto {
  @ApiProperty({ example: 'ALQUILER_OFICINA', description: 'Código único; solo mayúsculas, números y guion bajo' })
  @IsString() @MinLength(2) @MaxLength(30) @Matches(/^[A-Z][A-Z0-9_]*$/, { message: 'El código solo admite mayúsculas, números y guion bajo' })
  codigo: string;

  @ApiProperty() @IsString() @MinLength(2) @MaxLength(120)
  nombre: string;

  @ApiProperty({ enum: BLOQUES }) @IsIn(BLOQUES)
  bloque: (typeof BLOQUES)[number];

  @ApiProperty({ enum: FORMAS, description: 'OBRA = a la obra del documento; COMUN = se reparte; PERSONA = sueldo repartido entre las obras de la persona' })
  @IsIn(FORMAS)
  forma: (typeof FORMAS)[number];

  @ApiPropertyOptional({ description: 'Posición en la lista; sin valor va al final' }) @IsOptional() @IsInt() @Min(0) @Max(9999)
  orden?: number;
}

export class UpdateRubroDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @MinLength(2) @MaxLength(120)
  nombre?: string;

  @ApiPropertyOptional({ enum: BLOQUES }) @IsOptional() @IsIn(BLOQUES)
  bloque?: (typeof BLOQUES)[number];

  @ApiPropertyOptional({ enum: FORMAS }) @IsOptional() @IsIn(FORMAS)
  forma?: (typeof FORMAS)[number];

  @ApiPropertyOptional() @IsOptional() @IsBoolean()
  activo?: boolean;

  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(0) @Max(9999)
  orden?: number;
}

export class CreateReglaDto {
  @ApiProperty({ enum: TIPOS_REGLA }) @IsIn(TIPOS_REGLA)
  tipo: (typeof TIPOS_REGLA)[number];

  @ApiProperty({ description: 'Id del producto, categoría, proveedor (anexo) o centro de costos; o la clase de documento' })
  @IsString() @MinLength(1) @MaxLength(60)
  valor: string;

  @ApiProperty() @IsInt() @Min(1)
  id_rubro: number;
}

export class UpdateReglaDto {
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(1)
  id_rubro?: number;

  @ApiPropertyOptional() @IsOptional() @IsBoolean()
  activo?: boolean;
}

export class CentroCostoComunDto {
  @ApiProperty() @IsInt() @Min(1)
  id_centro_costo: number;
}

export class UpdateParametrosDto {
  @ApiPropertyOptional({ description: 'AHORRO desde este % del Meta del paquete', minimum: -100, maximum: 100 })
  @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) @Min(-100) @Max(100)
  semaforo_ahorro_pct?: number;

  @ApiPropertyOptional({ description: 'EN META desde este %; por debajo es SOBRECOSTO', minimum: -100, maximum: 100 })
  @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) @Min(-100) @Max(100)
  semaforo_en_meta_pct?: number;

  @ApiPropertyOptional({ example: '2026-10', description: 'Primer mes con reparto de costos (AAAA-MM)' })
  @IsOptional() @IsString() @Matches(/^\d{4}-(0[1-9]|1[0-2])$/, { message: 'El mes de inicio va como AAAA-MM' }) @SinMayusculasCampo()
  reparto_mes_inicio?: string;
}
