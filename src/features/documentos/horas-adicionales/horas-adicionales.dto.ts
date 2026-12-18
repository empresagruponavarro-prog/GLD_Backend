import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsNumber, IsOptional, IsString, Matches, Max, MaxLength, Min, MinLength } from 'class-validator';
import { ESTADOS_HORA, HORAS_MAXIMAS, type EstadoHora } from './horas.js';

const recortar = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
const FECHA = /^\d{4}-\d{2}-\d{2}$/;

export class RegistrarHoraAdicionalDto {
  @ApiProperty({ example: '2026-12-18', description: 'Día de las horas extra; no puede ser futuro' })
  @Matches(FECHA, { message: 'fecha debe ser YYYY-MM-DD' })
  fecha: string;

  @ApiProperty({ example: 12, description: 'Horas trabajadas de más (hasta 2 decimales)' })
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.25)
  @Max(HORAS_MAXIMAS)
  horas: number;

  @ApiPropertyOptional({ example: 15, description: 'Tarifa por hora sin IGV. Sin ella se usa la de la cotización del paquete (RN-06)' })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 4 })
  @Min(0.0001)
  tarifa?: number;

  @ApiProperty({ example: 'Guardianía de fin de semana por inauguración' })
  @IsString()
  @MinLength(3)
  @MaxLength(500)
  @Transform(recortar)
  motivo: string;
}

export class AprobarHoraAdicionalDto {
  @ApiPropertyOptional({ description: 'Obligatorio si con las horas el paquete pasa de su Meta (RN-08; 409 HORAS_SOBRE_META)' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  @Transform(recortar)
  motivo_sobre_meta?: string;
}

export class AnularHoraAdicionalDto {
  @ApiProperty() @IsString() @MinLength(3) @MaxLength(500) @Transform(recortar) motivo: string;
}

export class HoraAdicionalDto {
  @ApiProperty() id: number;
  @ApiProperty() id_documento_origen: number;
  @ApiProperty() fecha: string;
  @ApiProperty() horas: string;
  @ApiProperty() tarifa: string;
  @ApiProperty({ description: 'Horas × tarifa, sin IGV' }) monto: string;
  @ApiProperty() motivo: string;
  @ApiProperty({ enum: ESTADOS_HORA }) estado: EstadoHora;
  @ApiProperty() registrado_por: string;
  @ApiProperty({ nullable: true, type: String }) aprobado_por: string | null;
  @ApiProperty({ nullable: true, type: String }) aprobado_en: string | null;
  @ApiProperty({ nullable: true, type: String }) motivo_sobre_meta: string | null;
  @ApiProperty({ nullable: true, type: Number, description: 'La OS adicional que nació al aprobar' }) id_orden_adicional: number | null;
  @ApiProperty({ nullable: true, type: String }) numero_orden_adicional: string | null;
  @ApiProperty({ nullable: true, type: String }) anulado_por: string | null;
  @ApiProperty({ nullable: true, type: String }) motivo_anulacion: string | null;
  @ApiProperty() created_at: string;
}

export class HorasAdicionalesDto {
  @ApiProperty() id_documento_origen: number;
  @ApiProperty({ nullable: true, type: String }) numero_documento: string | null;
  @ApiProperty({ nullable: true, type: String }) proveedor: string | null;
  @ApiProperty({ nullable: true, type: String }) paquete: string | null;
  @ApiProperty({ description: 'La orden es de un paquete de pago simple: solo esas admiten horas adicionales' }) pago_simple: boolean;
  @ApiProperty({ description: 'Es una OS adicional: no admite más horas' }) es_adicional: boolean;
  @ApiProperty({ nullable: true, type: String, description: 'Tarifa por hora de la cotización del paquete (RN-06)' }) tarifa_cotizada: string | null;
  @ApiProperty({ nullable: true, type: String }) moneda_simbolo: string | null;
  @ApiProperty({ type: [HoraAdicionalDto] }) horas: HoraAdicionalDto[];
}
