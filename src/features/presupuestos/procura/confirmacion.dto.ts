import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsInt, IsNumber, IsOptional, IsString, MaxLength, Min } from 'class-validator';
import { ConciliacionResponseDto } from '../compromisos/compromisos.dto.js';
import { ResumenProcuraDto } from './paquetes.dto.js';

export class ProponerGanadorDto {
  @ApiProperty({ description: '`ppto_cotizacion.id` del paquete que se propone como ganadora' })
  @IsInt()
  @Min(1)
  id_cotizacion: number;

  @ApiPropertyOptional({ description: 'Por qué se propone. Obligatorio si la oferta supera el Meta del paquete (409 `MOTIVO_SOBRE_META`)' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  motivo?: string;

  @ApiPropertyOptional({ deprecated: true, description: 'Sin efecto desde el plan 14 (ya no se exigen 3 cotizaciones); se acepta por compatibilidad' })
  @IsOptional()
  @IsBoolean()
  sin_tres_cotizaciones?: boolean;
}

export class ProponerOrdenInternaDto {
  @ApiProperty({ description: 'Monto de la orden interna, sin IGV y en soles (por defecto en pantalla, el Meta del paquete)', example: 730.17 })
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  monto: number;

  @ApiPropertyOptional({ description: 'Comentario para el jefe de procura' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  comentario?: string;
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
