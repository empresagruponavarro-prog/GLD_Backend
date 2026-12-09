import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, Matches } from 'class-validator';
import { FORMATO_FECHA } from '../shared/fechas.js';

const MSG_FECHA = 'La fecha debe tener el formato AAAA-MM-DD';

export class GastosTiendaQueryDto {
  @ApiProperty({ description: 'Centros de costos de las tiendas, separados por coma (de 1 a 10)', example: '1,2,3' })
  @Matches(/^\d+(,\d+){0,9}$/, { message: 'Indique de 1 a 10 centros de costos separados por coma' })
  cc: string;

  @ApiPropertyOptional({ description: 'Órdenes emitidas desde esta fecha (AAAA-MM-DD)' })
  @IsOptional()
  @Matches(FORMATO_FECHA, { message: MSG_FECHA })
  desde?: string;

  @ApiPropertyOptional({ description: 'Órdenes emitidas hasta esta fecha (AAAA-MM-DD)' })
  @IsOptional()
  @Matches(FORMATO_FECHA, { message: MSG_FECHA })
  hasta?: string;
}
