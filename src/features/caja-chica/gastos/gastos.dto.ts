import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsInt, IsNumber, IsOptional, IsString, Matches, MaxLength, Min, MinLength } from 'class-validator';

import { SinMayusculasCampo } from '../../../platform/http/sin-mayusculas.decorator.js';

const FECHA_REGEX = /^\d{4}-\d{2}-\d{2}$/;

/** Un gasto de caja chica, boleta por boleta. Sin comprobante también se registra (movilidad, peajes…) y queda marcado. */
export class CreateGastoDto {
  @ApiProperty({ description: '`caja_fondo.id` del que sale el gasto' }) @IsInt() @Min(1)
  id_fondo: number;

  @ApiProperty({ example: '2026-11-24' }) @Matches(FECHA_REGEX)
  fecha: string;

  @ApiProperty({ example: 120 }) @IsNumber({ maxDecimalPlaces: 2 }) @Min(0.01)
  monto: number;

  @ApiProperty({ maxLength: 300 }) @IsString() @MinLength(3) @MaxLength(300)
  descripcion: string;

  @ApiPropertyOptional({ example: 'F001-000123', description: 'Factura o boleta; vacío si no hay comprobante' }) @IsOptional() @IsString() @MaxLength(60)
  comprobante?: string;

  @ApiPropertyOptional({ description: '`CentroCostos.id` de la obra; si no es una obra, use `destino` (Taller, Almacén, Administrativo…)' }) @IsOptional() @IsInt() @Min(1)
  id_centro_costo?: number;

  @ApiPropertyOptional({ maxLength: 160, description: 'Obligatorio si no hay centro de costos' }) @IsOptional() @IsString() @MaxLength(160)
  destino?: string;

  @ApiPropertyOptional({ maxLength: 300, description: 'Obligatoria si el gasto supera el saldo del fondo' }) @IsOptional() @IsString() @MaxLength(300)
  nota?: string;

  @ApiPropertyOptional({ maxLength: 200, description: 'Nombre del archivo (foto o PDF) de la boleta; por ahora solo se guarda el nombre' }) @IsOptional() @IsString() @MaxLength(200) @SinMayusculasCampo()
  adjunto_nombre?: string;
}
