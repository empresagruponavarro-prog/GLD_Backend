import { ApiProperty } from '@nestjs/swagger';
import { IsNotEmpty, IsString, MaxLength } from 'class-validator';

export class RevertirDto {
  @ApiProperty({ description: 'Obligatorio: por qué se revierte. Queda registrado y en las órdenes anuladas' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  motivo: string;
}

export class ReversionDocumentoDto {
  @ApiProperty({ example: 'OS-000026' }) numero: string;
  @ApiProperty({ example: 'ORDEN_SERVICIO' }) clase: string;
  @ApiProperty({ type: String, nullable: true }) proveedor: string | null;
  @ApiProperty({ description: 'Importe bruto, en la moneda de la orden' }) monto: number;
  @ApiProperty({ type: String, nullable: true }) simbolo: string | null;
}

export class ReversionCotizacionDto {
  @ApiProperty({ example: 'COT-2026-000124' }) numero: string;
  @ApiProperty({ type: String, nullable: true }) proveedor: string | null;
  @ApiProperty({ type: Number, nullable: true }) total: number | null;
  @ApiProperty({ type: String, nullable: true }) simbolo: string | null;
}

export class ReversionPaqueteDto {
  @ApiProperty() id: number;
  @ApiProperty({ example: 'PQ-04' }) codigo: string;
  @ApiProperty() nombre: string;
  @ApiProperty({ type: [ReversionDocumentoDto], description: 'Órdenes que se anulan' }) documentos: ReversionDocumentoDto[];
  @ApiProperty({ type: [String], description: 'FUR que se anulan' }) furs: string[];
  @ApiProperty({ type: [ReversionCotizacionDto], description: 'Cotizaciones que se borran' }) cotizaciones: ReversionCotizacionDto[];
  @ApiProperty({ description: 'Lo que dejaría de estar adjudicado, en soles sin IGV' }) adjudicado: number;
}

export class ReversionPreviaDto {
  @ApiProperty({ type: [ReversionPaqueteDto], description: 'Solo los paquetes que tienen algo que revertir' }) paquetes: ReversionPaqueteDto[];
  @ApiProperty({ type: [String], description: 'Lo que hay que deshacer antes; con uno solo no se revierte nada' }) bloqueos: string[];
  @ApiProperty() revertible: boolean;
}
