import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsInt, IsOptional, ValidateNested } from 'class-validator';
import { SemanaCalendarioDto } from '../avance/avance.dto.js';

export class LineaAvancePaqueteDto {
  @ApiProperty() @IsInt() @Type(() => Number) idPaquete: number;
  @ApiProperty({ nullable: true, description: 'Lo avanzado SOLO en esa semana, de 0 a 100 (no el acumulado). null borra el dato.' })
  @IsOptional()
  avance: number | null;
}

export class GuardarAvancePaquetesDto {
  @ApiProperty({ type: [LineaAvancePaqueteDto] })
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(500) @ValidateNested({ each: true }) @Type(() => LineaAvancePaqueteDto)
  lineas: LineaAvancePaqueteDto[];
}

export class AvancePaqueteDto {
  @ApiProperty() id: number;
  @ApiProperty({ example: 'PQ-01' }) codigo: string;
  @ApiProperty() nombre: string;
  @ApiProperty({ example: 'PPTO-2026-001' }) presupuesto: string;
  @ApiProperty({ description: 'Tiene una orden de servicio con contrato de valorización: su avance se usa para valorizarla' }) con_contrato: boolean;
  /** Avance de cada semana (1-16); null = sin reportar. */
  @ApiProperty({ type: [Number], nullable: true }) avance: (number | null)[];
  @ApiProperty({ type: [Number], description: 'Semanas cuyo dato se registró en el paquete de otra versión del presupuesto' }) heredadas: number[];
  /** Acumulado (0-100). */
  @ApiProperty() real_acumulado: number;
}

export class AvancePaquetesObraDto {
  @ApiProperty() hoy: string;
  @ApiProperty() inicio_semana_1: string;
  @ApiProperty() semana_en_curso: number;
  @ApiProperty({ type: [SemanaCalendarioDto] }) semanas: SemanaCalendarioDto[];
  @ApiProperty({ type: [AvancePaqueteDto] }) paquetes: AvancePaqueteDto[];
}

export class ResultadoAvancePaquetesDto {
  @ApiProperty() semana: number;
  @ApiProperty() lineas: number;
}
