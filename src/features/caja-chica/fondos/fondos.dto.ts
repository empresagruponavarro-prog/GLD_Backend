import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsInt, IsNumber, IsOptional, IsString, Matches, MaxLength, Min, MinLength } from 'class-validator';

const FECHA_REGEX = /^\d{4}-\d{2}-\d{2}$/;

/** Constituir un fondo de caja chica (lo hace Administración). */
export class CreateFondoDto {
  @ApiProperty({ description: '`trabajador.id_anexo` de quien queda a cargo del fondo' }) @IsInt() @Min(1)
  id_trabajador: number;

  @ApiProperty({ example: 3000 }) @IsNumber({ maxDecimalPlaces: 2 }) @Min(0.01)
  monto: number;

  @ApiProperty({ example: '2026-12-01', description: 'Fecha de entrega del dinero' }) @Matches(FECHA_REGEX)
  fecha: string;

  @ApiPropertyOptional({ example: 'RAD 415' }) @IsOptional() @IsString() @MaxLength(120)
  empresa?: string;
}

/** Subir o bajar el monto del fondo en lugar de pagar la reposición; queda en el historial con su motivo. */
export class AjustarFondoDto {
  @ApiProperty({ example: 3500 }) @IsNumber({ maxDecimalPlaces: 2 }) @Min(0.01)
  monto: number;

  @ApiProperty({ maxLength: 300 }) @IsString() @MinLength(3) @MaxLength(300)
  motivo: string;
}
