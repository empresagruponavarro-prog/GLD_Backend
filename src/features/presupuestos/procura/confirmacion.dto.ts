import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsInt, IsOptional, IsString, MaxLength, Min } from 'class-validator';
import { ConciliacionResponseDto } from '../compromisos/compromisos.dto.js';
import { ResumenProcuraDto } from './paquetes.dto.js';

export class ProponerGanadorDto {
  @ApiProperty({ description: '`ppto_cotizacion.id` del paquete que se propone como ganadora' })
  @IsInt()
  @Min(1)
  id_cotizacion: number;

  @ApiPropertyOptional({ description: 'Por qué se propone (obligatorio con `sin_tres_cotizaciones`)' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  motivo?: string;

  @ApiPropertyOptional({ description: 'Propone aunque la oferta supere el Meta y haya menos de 3 cotizaciones; exige `motivo`' })
  @IsOptional()
  @IsBoolean()
  sin_tres_cotizaciones?: boolean;
}

export class ConfirmarGanadorDto {
  @ApiPropertyOptional({ description: 'La cotización que se está viendo: si la propuesta cambió mientras tanto, 409 `PROPUESTA_CAMBIADA`' })
  @IsOptional()
  @IsInt()
  @Min(1)
  id_cotizacion?: number;
}

export class ObservarPropuestaDto {
  @ApiPropertyOptional({ description: 'Obligatorio: qué debe corregir procura' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  motivo?: string;
}

export class ConfirmacionResponseDto extends ResumenProcuraDto {
  @ApiProperty({ type: ConciliacionResponseDto, description: 'Los FUR y las órdenes que se emitieron' })
  compromisos: ConciliacionResponseDto;
}
