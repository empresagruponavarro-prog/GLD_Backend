import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsInt, IsNumber, IsOptional, IsString, Matches, MaxLength, Min, MinLength } from 'class-validator';

const FECHA_REGEX = /^\d{4}-\d{2}-\d{2}$/;

/** Constituir el fondo fijo de una obra. Lo que no se envía sale de la ficha (responsable) o de los parámetros (monto y tope). */
export class ConstituirFondoFijoDto {
  @ApiPropertyOptional({ description: '`anexos.id` de quien queda a cargo; por defecto, el residente de la ficha' }) @IsOptional() @IsInt() @Min(1)
  id_trabajador?: number;

  @ApiPropertyOptional({ example: 300 }) @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0.01)
  monto?: number;

  @ApiPropertyOptional({ description: 'Obligatorio si el monto no es el de defecto' }) @IsOptional() @IsString() @MinLength(3) @MaxLength(300)
  motivo_monto?: string;

  @ApiPropertyOptional({ example: 100, description: 'Tope por gasto' }) @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0.01)
  tope_gasto?: number;

  @ApiPropertyOptional({ description: 'Obligatorio si la obra no está «En ejecución»' }) @IsOptional() @IsString() @MinLength(3) @MaxLength(300)
  emergencia_motivo?: string;

  @ApiProperty({ example: '2026-12-14', description: 'Fecha de entrega del dinero' }) @Matches(FECHA_REGEX)
  fecha: string;
}

export class CambiarTopeDto {
  @ApiProperty({ example: 150 }) @IsNumber({ maxDecimalPlaces: 2 }) @Min(0.01)
  tope_gasto: number;

  @ApiProperty({ maxLength: 300 }) @IsString() @MinLength(3) @MaxLength(300)
  motivo: string;
}

/** Devolución del saldo, con la que se cierra el fondo (RN-29). */
export class CerrarFondoFijoDto {
  @ApiProperty({ example: '2026-12-31' }) @Matches(FECHA_REGEX)
  fecha: string;

  @ApiProperty({ description: 'Debe ser el saldo del fondo' }) @IsNumber({ maxDecimalPlaces: 2 }) @Min(0)
  monto: number;

  @ApiProperty({ maxLength: 40 }) @IsString() @MinLength(3) @MaxLength(40)
  nro_operacion: string;
}
