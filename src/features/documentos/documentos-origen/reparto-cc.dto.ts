import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsInt, IsNumber, Min, ValidateNested } from 'class-validator';

/** Una parte del costo de la orden que va a un centro de costos (plan 18, RN-17). */
export class RepartoCcLineaDto {
  @ApiProperty({ description: 'Centro de costos que recibe esta parte' })
  @IsInt()
  @Min(1)
  id_centro_costo: number;

  @ApiProperty({ description: 'Parte del monto sin IGV de la orden, en su moneda', example: 1200.5 })
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  monto: number;
}

export class GuardarRepartoCcDto {
  @ApiProperty({ type: [RepartoCcLineaDto], description: 'Vacía quita el reparto. Los montos deben sumar el monto sin IGV de la orden y los centros de costos no se repiten' })
  @IsArray()
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => RepartoCcLineaDto)
  lineas: RepartoCcLineaDto[];
}

export class RepartoCcFilaDto {
  @ApiProperty() id_centro_costo: number;
  @ApiProperty({ nullable: true, type: String }) centro_costo: string | null;
  @ApiProperty() monto: number;
  @ApiProperty({ description: 'Parte del monto de la orden, con 2 decimales' }) porcentaje: number;
  @ApiProperty({ nullable: true, type: String }) registrado_por: string | null;
  @ApiProperty({ nullable: true, type: String }) registrado_en: string | null;
}

export class RepartoCcDto {
  @ApiProperty() id_documento_origen: number;
  @ApiProperty({ nullable: true, type: String }) numero_documento: string | null;
  @ApiProperty({ description: 'Centro de costos principal de la orden (el de Tesorería y la recepción)' , nullable: true, type: Number }) id_centro_costo: number | null;
  @ApiProperty({ nullable: true, type: String }) moneda_simbolo: string | null;
  @ApiProperty({ description: 'Monto sin IGV de la orden: lo que el reparto debe sumar' }) monto_documento: number;
  @ApiProperty({ type: [RepartoCcFilaDto], description: 'Vacío = la orden va entera a su centro de costos principal' }) lineas: RepartoCcFilaDto[];
}
