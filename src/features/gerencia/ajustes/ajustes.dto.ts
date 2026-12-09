import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsInt, IsNumber, IsOptional, IsString, Matches, Max, MaxLength, Min, MinLength } from 'class-validator';

export const TIPOS_AJUSTE = ['CARGO', 'RECLASIFICACION'] as const;

export class CrearAjusteDto {
  @ApiProperty({ enum: TIPOS_AJUSTE, description: 'CARGO = costo sin documento; RECLASIFICACION = otro rubro para un gasto' })
  @IsIn(TIPOS_AJUSTE)
  tipo: (typeof TIPOS_AJUSTE)[number];

  @ApiProperty({ example: '2026-11', description: 'Mes (AAAA-MM) al que corresponde el ajuste' })
  @Matches(/^\d{4}-(0[1-9]|1[0-2])$/, { message: 'El mes debe tener el formato AAAA-MM' })
  mes: string;

  @ApiProperty({ description: 'Rubro al que va el cargo o al que pasa el gasto' })
  @IsInt() @Min(1)
  id_rubro: number;

  @ApiPropertyOptional({ description: 'CARGO: obra que carga el costo' })
  @IsOptional() @IsInt() @Min(1)
  id_centro_costo?: number;

  @ApiPropertyOptional({ description: 'CARGO: importe en soles, sin IGV' })
  @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0.01) @Max(999_999_999)
  monto?: number;

  @ApiPropertyOptional({ description: 'RECLASIFICACION: un pago (manda sobre la línea y el documento)' })
  @IsOptional() @IsInt() @Min(1)
  id_pago?: number;

  @ApiPropertyOptional({ description: 'RECLASIFICACION: una línea de orden' })
  @IsOptional() @IsInt() @Min(1)
  id_linea_documento?: number;

  @ApiPropertyOptional({ description: 'RECLASIFICACION: un documento completo' })
  @IsOptional() @IsInt() @Min(1)
  id_documento_origen?: number;

  @ApiProperty({ example: 'Flete que corresponde a gastos de movilización' })
  @IsString() @MinLength(3) @MaxLength(300)
  motivo: string;
}

export class AnularAjusteDto {
  @ApiProperty() @IsString() @MinLength(3) @MaxLength(300)
  motivo: string;
}
