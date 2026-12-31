import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsInt, Min } from 'class-validator';

export class PaquetesCcQueryDto {
  @ApiProperty({ example: 197, description: 'Centro de costo (obra)' })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  id_centro_costo: number;
}

export class ContratistaPaqueteDto {
  @ApiProperty({ description: 'anexos.id' }) id_proveedor: number;
  @ApiProperty() nombre: string;
  @ApiProperty({ nullable: true, type: String }) numero_orden: string | null;
  @ApiProperty({ nullable: true, type: Number, description: 'contrato_valorizacion.id de su orden' }) id_contrato: number | null;
  @ApiProperty({ description: 'Se le puede descontar: su orden tiene contrato de valorización' }) deducible: boolean;
  @ApiProperty({ nullable: true, type: String, description: 'Por qué no se le puede descontar' }) motivo: string | null;
}

export class PaqueteCcDto {
  @ApiProperty({ description: 'ppto_paquete.id' }) id: number;
  @ApiProperty({ example: 'PQ-01' }) codigo: string;
  @ApiProperty({ example: 'DRYWALL' }) nombre: string;
  @ApiProperty({ example: 'PPTO-2026-001' }) presupuesto: string;
  @ApiProperty({ nullable: true, type: Number, description: 'categoria.id del paquete' }) id_categoria: number | null;
  @ApiProperty({ type: ContratistaPaqueteDto, isArray: true, description: 'A quién se le adjudicó (vacío = sin contratista)' }) contratistas: ContratistaPaqueteDto[];
}
