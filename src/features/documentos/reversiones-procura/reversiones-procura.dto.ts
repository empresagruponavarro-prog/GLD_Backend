import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional } from 'class-validator';

export class ListReversionesQueryDto {
  @ApiPropertyOptional({ enum: ['true', 'false'], description: 'Por defecto `true`: solo las que nadie ha revisado' })
  @IsOptional()
  @IsIn(['true', 'false'])
  pendientes?: string;
}

export class OrdenAnuladaDto {
  @ApiProperty() id: number;
  @ApiProperty({ example: 'OS-000026' }) numero: string;
  @ApiProperty({ example: 'ORDEN_SERVICIO' }) clase: string;
  @ApiProperty({ type: String, nullable: true }) proveedor: string | null;
  @ApiProperty({ description: 'Importe bruto, en la moneda de la orden' }) monto: number;
  @ApiProperty({ type: String, nullable: true }) simbolo: string | null;
}

export class ReversionProcuraDto {
  @ApiProperty() id: number;
  @ApiProperty({ example: 'PPTO-2026-398' }) presupuesto: string;
  @ApiProperty({ type: String, nullable: true }) centro_costo: string | null;
  @ApiProperty({ example: 'PQ-04 DRYWALL' }) paquete: string;
  @ApiProperty() motivo: string;
  @ApiProperty() usuario: string;
  @ApiProperty() creado_en: string;
  @ApiProperty({ type: String, nullable: true }) revisado_por: string | null;
  @ApiProperty({ type: String, nullable: true }) revisado_en: string | null;
  @ApiProperty({ type: [OrdenAnuladaDto] }) documentos: OrdenAnuladaDto[];
}
