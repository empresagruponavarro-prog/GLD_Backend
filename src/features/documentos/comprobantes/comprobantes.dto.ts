import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { IsBooleanString, IsIn, IsInt, IsNumber, IsOptional, IsString, Matches, Max, MaxLength, Min, MinLength } from 'class-validator';
import { ESTADOS_COMPROBANTE, TIPOS_COMPROBANTE } from './comprobantes.reglas.js';

const recortar = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
const FECHA = /^\d{4}-\d{2}-\d{2}$/;

export class CrearComprobanteDto {
  @ApiProperty({ description: 'Orden de compra o de servicio a la que sustenta' })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  id_documento_origen: number;

  @ApiPropertyOptional({ description: 'Ingreso de almacén al que pertenece (RN-18: un solo registro)' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  id_almacen_documento?: number;

  @ApiPropertyOptional({ description: 'Cuota de valorización a la que pertenece' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  id_valorizacion?: number;

  @ApiProperty({ enum: TIPOS_COMPROBANTE })
  @IsIn(TIPOS_COMPROBANTE)
  tipo: string;

  @ApiProperty({ example: 'F001', description: 'Puede ir vacía (comprobantes sin serie)' })
  @IsString()
  @MaxLength(20)
  @Transform(recortar)
  serie: string;

  @ApiProperty({ example: '4567' })
  @IsString()
  @MinLength(1)
  @MaxLength(30)
  @Transform(recortar)
  numero: string;

  @ApiProperty({ example: '2026-12-18', description: 'No puede ser futura; de aquí sale el año (RN-15)' })
  @Matches(FECHA, { message: 'fecha_emision debe ser YYYY-MM-DD' })
  fecha_emision: string;

  @ApiPropertyOptional({ description: 'Obligatorio en factura, boleta, recibo por honorarios y nota de crédito; las guías no llevan importe' })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(999999999)
  importe?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  @Transform(recortar)
  observaciones?: string;
}

export class ActualizarComprobanteDto {
  @ApiProperty({ enum: TIPOS_COMPROBANTE })
  @IsIn(TIPOS_COMPROBANTE)
  tipo: string;

  @ApiProperty()
  @IsString()
  @MaxLength(20)
  @Transform(recortar)
  serie: string;

  @ApiProperty()
  @IsString()
  @MinLength(1)
  @MaxLength(30)
  @Transform(recortar)
  numero: string;

  @ApiProperty()
  @Matches(FECHA, { message: 'fecha_emision debe ser YYYY-MM-DD' })
  fecha_emision: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(999999999)
  importe?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  @Transform(recortar)
  observaciones?: string;
}

export class AnularComprobanteDto {
  @ApiProperty({ description: 'Por qué se anula; el comprobante no se borra' })
  @IsString()
  @MinLength(3)
  @MaxLength(500)
  @Transform(recortar)
  motivo: string;
}

export class ListaComprobantesQueryDto {
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(200) pageSize?: number;
  @ApiPropertyOptional({ description: 'Fecha de emisión desde (YYYY-MM-DD)' }) @IsOptional() @Matches(FECHA) desde?: string;
  @ApiPropertyOptional({ description: 'Fecha de emisión hasta (YYYY-MM-DD)' }) @IsOptional() @Matches(FECHA) hasta?: string;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(1) id_centro_costo?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(1) id_proveedor?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(1) id_documento_origen?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(1) id_almacen_documento?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(1) id_valorizacion?: number;
  @ApiPropertyOptional({ enum: TIPOS_COMPROBANTE }) @IsOptional() @IsIn(TIPOS_COMPROBANTE) tipo?: string;
  @ApiPropertyOptional({ enum: ESTADOS_COMPROBANTE }) @IsOptional() @IsIn(ESTADOS_COMPROBANTE) estado?: string;
  @ApiPropertyOptional({ description: 'true = solo los que no tienen ningún archivo («Sin archivo», RN-21)' }) @IsOptional() @IsBooleanString() sin_archivo?: string;
  @ApiPropertyOptional({ description: 'Busca en serie, número, orden y proveedor' }) @IsOptional() @IsString() @MaxLength(60) q?: string;
}

export class ResumenComprobantesQueryDto {
  @ApiPropertyOptional() @IsOptional() @Matches(FECHA) desde?: string;
  @ApiPropertyOptional() @IsOptional() @Matches(FECHA) hasta?: string;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(1) id_centro_costo?: number;
}

export class CajaChicaQueryDto {
  @ApiPropertyOptional() @IsOptional() @Matches(FECHA) desde?: string;
  @ApiPropertyOptional() @IsOptional() @Matches(FECHA) hasta?: string;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(1) id_centro_costo?: number;
}

export class ArchivoComprobanteDto {
  @ApiProperty() id: number;
  @ApiProperty() nombre: string;
  @ApiProperty() bytes: number;
}

export class ComprobanteDto {
  @ApiProperty() id: number;
  @ApiProperty() id_documento_origen: number;
  @ApiProperty({ nullable: true }) numero_orden: string | null;
  @ApiProperty() clase_documento: string | null;
  @ApiProperty({ nullable: true }) id_proveedor: number | null;
  @ApiProperty({ nullable: true }) proveedor: string | null;
  @ApiProperty({ nullable: true }) id_centro_costo: number | null;
  @ApiProperty({ nullable: true }) centro_costo: string | null;
  @ApiProperty({ nullable: true }) id_almacen_documento: number | null;
  @ApiProperty({ nullable: true }) numero_ingreso: string | null;
  @ApiProperty({ nullable: true }) id_valorizacion: number | null;
  @ApiProperty({ nullable: true }) numero_valorizacion: string | null;
  @ApiProperty({ enum: TIPOS_COMPROBANTE }) tipo: string;
  @ApiProperty() serie: string;
  @ApiProperty() numero: string;
  @ApiProperty({ description: 'Serie y número unidos: F001-4567' }) numero_completo: string;
  @ApiProperty() fecha_emision: string;
  @ApiProperty() anio: number;
  @ApiProperty({ nullable: true, description: 'Con signo: la nota de crédito va en negativo' }) importe: number | null;
  @ApiProperty({ enum: ESTADOS_COMPROBANTE }) estado: string;
  @ApiProperty({ nullable: true }) observaciones: string | null;
  @ApiProperty({ nullable: true }) motivo_anulacion: string | null;
  @ApiProperty() registrado_por: string;
  @ApiProperty() created_at: string;
  @ApiProperty({ type: [ArchivoComprobanteDto] }) archivos: ArchivoComprobanteDto[];
  @ApiProperty({ description: 'No tiene ningún archivo («Sin archivo»)' }) sin_archivo: boolean;
}

export class ComprobantesPaginadosDto {
  @ApiProperty({ type: [ComprobanteDto] }) data: ComprobanteDto[];
  @ApiProperty() total: number;
  @ApiProperty() page: number;
  @ApiProperty() pageSize: number;
}

export class ResumenGrupoDto {
  @ApiProperty() clave: string;
  @ApiProperty() etiqueta: string;
  @ApiProperty() cantidad: number;
  @ApiProperty({ description: 'Suma con signo, en la moneda de cada orden (sin convertir)' }) importe: number;
}

export class OrdenSinComprobanteDto {
  @ApiProperty() id_documento_origen: number;
  @ApiProperty({ nullable: true }) numero_orden: string | null;
  @ApiProperty({ nullable: true }) proveedor: string | null;
  @ApiProperty({ nullable: true }) centro_costo: string | null;
  @ApiProperty() pagado: number;
  @ApiProperty({ nullable: true }) ultimo_pago: string | null;
}

export class ResumenComprobantesDto {
  @ApiProperty({ type: [ResumenGrupoDto] }) por_mes: ResumenGrupoDto[];
  @ApiProperty({ type: [ResumenGrupoDto] }) por_obra: ResumenGrupoDto[];
  @ApiProperty({ type: [ResumenGrupoDto] }) por_tipo: ResumenGrupoDto[];
  @ApiProperty() total_importe: number;
  @ApiProperty() total_comprobantes: number;
  @ApiProperty({ type: [OrdenSinComprobanteDto], description: 'Órdenes con pagos ejecutados y sin factura, boleta ni recibo vigente (RN-22)' })
  pagadas_sin_comprobante: OrdenSinComprobanteDto[];
}

export class ComprobanteCajaChicaDto {
  @ApiProperty() id_gasto: number;
  @ApiProperty() fecha: string;
  @ApiProperty({ nullable: true }) tipo: string | null;
  @ApiProperty({ nullable: true }) comprobante: string | null;
  @ApiProperty({ nullable: true }) proveedor: string | null;
  @ApiProperty() monto: number;
  @ApiProperty({ nullable: true }) id_centro_costo: number | null;
  @ApiProperty({ nullable: true }) centro_costo: string | null;
  @ApiProperty() tipo_fondo: string;
  @ApiProperty() con_archivo: boolean;
}
