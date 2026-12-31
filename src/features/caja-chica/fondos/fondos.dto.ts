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

  @ApiPropertyOptional({ description: 'Empresa del grupo; si no se envía se busca por el texto de `empresa`' }) @IsOptional() @IsInt() @Min(1)
  id_empresa?: number;
}

/** Subir o bajar el monto del fondo en lugar de pagar la reposición; queda en el historial con su motivo. */
/** Abre (o devuelve) el fondo de reembolso de quien pagó con su dinero. */
export class ReembolsoDto {
  @ApiProperty({ description: '`anexos.id` del trabajador' }) @IsInt() @Min(1)
  id_trabajador: number;
}

export class AjustarFondoDto {
  @ApiProperty({ example: 3500 }) @IsNumber({ maxDecimalPlaces: 2 }) @Min(0.01)
  monto: number;

  @ApiProperty({ maxLength: 300 }) @IsString() @MinLength(3) @MaxLength(300)
  motivo: string;
}

/** Modelo nuevo: el trabajador deposita lo que le sobró de la caja. */
export class DepositoSobranteDto {
  @ApiProperty({ example: 200 }) @IsNumber({ maxDecimalPlaces: 2 }) @Min(0.01)
  monto: number;

  @ApiProperty({ example: '2026-12-28' }) @Matches(FECHA_REGEX)
  fecha: string;

  @ApiProperty({ example: '00458211', description: 'Número de operación del depósito' }) @IsString() @MinLength(1) @MaxLength(40)
  nro_operacion: string;
}
