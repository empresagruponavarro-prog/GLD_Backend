import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsInt, IsOptional, IsString, Matches, MaxLength, Min } from 'class-validator';
import { FORMATO_FECHA } from '../shared/fechas.js';

const MSG_FECHA = 'La fecha debe tener el formato AAAA-MM-DD';

export class TableroQueryDto {
  @ApiPropertyOptional({ description: 'Obras que estuvieron en ejecución desde esta fecha (AAAA-MM-DD)' })
  @IsOptional()
  @Matches(FORMATO_FECHA, { message: MSG_FECHA })
  desde?: string;

  @ApiPropertyOptional({ description: 'Obras que ya habían empezado hasta esta fecha (AAAA-MM-DD)' })
  @IsOptional()
  @Matches(FORMATO_FECHA, { message: MSG_FECHA })
  hasta?: string;

  @ApiPropertyOptional({ description: 'Cliente (centro de costos principal)' })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  cliente?: string;

  @ApiPropertyOptional({ description: 'Tipo de obra (id del catálogo)' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  id_tipo_obra?: number;
}
