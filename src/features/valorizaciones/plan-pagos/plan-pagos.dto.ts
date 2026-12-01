import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsInt, IsOptional, IsString, Matches, Max, MaxLength, Min } from 'class-validator';
import { PORCENTAJE_REGEX } from '../../requerimientos/cotizaciones/cotizacion.dto.js';
import { DECIMAL_REGEX, FECHA_REGEX } from '../../requerimientos/requerimiento/requerimiento.dto.js';
import type { CuotaJson } from '../shared/serializar.js';

/** La oferta tal como se escribe en la cotización de un paquete, con sus condiciones del contratista. No se guarda nada. */
export class SimularPlanPagosDto {
  @ApiProperty({ example: '14160.00', description: 'Total de la oferta (con IGV si `incluye_igv`); mayor a 0' })
  @Matches(DECIMAL_REGEX, { message: 'total debe ser un decimal no negativo' })
  total: string;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  incluye_igv?: boolean;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  afecto_igv?: boolean;

  @ApiPropertyOptional({ default: 'PEN' })
  @IsOptional()
  @IsString()
  @MaxLength(10)
  moneda_id?: string;

  @ApiPropertyOptional({ example: 'S/' })
  @IsOptional()
  @IsString()
  @MaxLength(10)
  moneda_simbolo?: string;

  @ApiPropertyOptional({ description: 'Fecha del tipo de cambio si no es en soles (por defecto, hoy)' })
  @IsOptional()
  @Matches(FECHA_REGEX, { message: 'fecha debe tener formato YYYY-MM-DD' })
  fecha?: string;

  @ApiPropertyOptional({ description: 'Proveedor (anexo): decide si está exceptuado de la retención del IGV' })
  @IsOptional()
  @IsInt()
  @Min(1)
  id_proveedor?: number;

  @ApiProperty({ example: '15' })
  @Matches(PORCENTAJE_REGEX, { message: 'adelanto_porcentaje debe ser un porcentaje entre 0 y 100' })
  adelanto_porcentaje: string;

  @ApiProperty({ example: '10' })
  @Matches(PORCENTAJE_REGEX, { message: 'garantia_porcentaje debe ser un porcentaje entre 0 y 100' })
  garantia_porcentaje: string;

  @ApiProperty({ minimum: 1, maximum: 12 })
  @IsInt()
  @Min(1)
  @Max(12)
  numero_valorizaciones: number;

  @ApiProperty({ minimum: 0, maximum: 36 })
  @IsInt()
  @Min(0)
  @Max(36)
  meses_garantia: number;
}

export class DevolucionGarantiaDto {
  @ApiProperty() monto: string;
  @ApiProperty({ description: 'Meses después de liquidar' }) meses: number;
}

export class PlanPagosResponseDto {
  @ApiProperty() total_sin_igv: string;
  @ApiProperty() igv: string;
  @ApiProperty() total: string;
  @ApiProperty({ description: 'El adelanto (si lo hay) y las valorizaciones, como en la matriz de pagos del contrato', type: 'array', items: { type: 'object' } })
  cuotas: CuotaJson[];
  @ApiProperty({ type: DevolucionGarantiaDto }) devolucion_garantia: DevolucionGarantiaDto;
}
