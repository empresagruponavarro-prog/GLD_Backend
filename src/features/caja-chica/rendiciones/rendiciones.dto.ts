import { ApiProperty } from '@nestjs/swagger';
import { IsInt, IsString, Matches, MaxLength, Min, MinLength } from 'class-validator';

const FECHA_REGEX = /^\d{4}-\d{2}-\d{2}$/;

/** Arma una rendición con los gastos del fondo que aún no se rindieron dentro del rango de fechas. */
export class ArmarRendicionDto {
  @ApiProperty() @IsInt() @Min(1)
  id_fondo: number;

  @ApiProperty({ example: '2026-11-24' }) @Matches(FECHA_REGEX)
  desde: string;

  @ApiProperty({ example: '2026-11-27' }) @Matches(FECHA_REGEX)
  hasta: string;

  @ApiProperty({ maxLength: 200, description: 'Motivo o proyecto, p. ej. «Visita técnica a tiendas»' }) @IsString() @MinLength(3) @MaxLength(200)
  motivo: string;

  @ApiProperty({ description: 'Jefe que ordenó el gasto (`anexos.id` de un trabajador)' }) @IsInt() @Min(1)
  id_solicitado_por: number;
}

/** Devuelve la rendición al auxiliar con el motivo de la observación. */
export class ObservarRendicionDto {
  @ApiProperty({ maxLength: 300 }) @IsString() @MinLength(3) @MaxLength(300)
  comentario: string;
}
