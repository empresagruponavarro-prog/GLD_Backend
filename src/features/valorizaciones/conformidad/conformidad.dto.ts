import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { IsInt, IsOptional, IsString, Matches, MaxLength, Min } from 'class-validator';

const recortar = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

export class DarConformidadDto {
  @ApiProperty({ description: 'Orden de servicio a la que se da la conformidad' })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  id_documento_origen: number;

  @ApiPropertyOptional({ example: '2026-12-18', description: 'Fecha de la conformidad (hasta hoy). Sin ella, hoy' })
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'fecha debe ser YYYY-MM-DD' })
  fecha?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  @Transform(recortar)
  observacion?: string;
}

export class ListaConformidadesQueryDto {
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(1) id_documento_origen?: number;
}

export class ConformidadDto {
  @ApiProperty() id: number;
  @ApiProperty({ example: 'CS-000001' }) numero: string;
  @ApiProperty() id_documento_origen: number;
  @ApiProperty({ nullable: true }) numero_orden: string | null;
  @ApiProperty({ nullable: true }) proveedor: string | null;
  @ApiProperty({ nullable: true }) centro_costo: string | null;
  @ApiProperty() fecha: string;
  @ApiProperty() dada_por: string;
  @ApiProperty({ nullable: true }) observacion: string | null;
  @ApiProperty({ description: 'La conformidad cerró el contrato de valorización (pago simple con 100 % de adelanto, RN-11)' }) cerro_contrato: boolean;
}
