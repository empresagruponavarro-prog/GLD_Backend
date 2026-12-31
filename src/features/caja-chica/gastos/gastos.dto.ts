import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsIn, IsInt, IsNumber, IsOptional, IsString, Matches, MaxLength, Max, Min, MinLength, ValidateNested } from 'class-validator';
import { MEDIOS_PAGO, TIPOS_COMPROBANTE, type MedioPago, type TipoComprobante } from '../caja-chica.reglas.js';

const FECHA_REGEX = /^\d{4}-\d{2}-\d{2}$/;

/** Una parte del gasto: a qué obra y paquete se carga y cuánto (plan 23). */
export class FilaRepartoDto {
  @ApiProperty({ description: '`CentroCostos.id`' }) @IsInt() @Min(1)
  id_centro_costo: number;

  @ApiPropertyOptional({ nullable: true, type: Number, description: '`ppto_paquete.id` de la obra; `null` = gasto general de la obra. Si la obra tiene paquetes hay que enviarlo' }) @IsOptional() @IsInt() @Min(1)
  id_ppto_paquete?: number | null;

  @ApiProperty({ example: 200 }) @IsNumber({ maxDecimalPlaces: 2 }) @Min(0.01)
  monto: number;

  @ApiPropertyOptional({ example: 100, description: 'Porcentaje que se descuenta al contratista del paquete (0 = no es deducible). El descuento nace al aprobar la rendición' })
  @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(100)
  porcentaje_deducible?: number;

  @ApiPropertyOptional({ nullable: true, type: Number, description: 'Contrato al que se descuenta: solo hace falta si el paquete tiene más de un contratista' }) @IsOptional() @IsInt() @Min(1)
  id_contrato?: number | null;
}

/** Un gasto de caja chica, boleta por boleta (formato de rendición, plan 19). Sin comprobante también se registra y queda marcado. */
export class CreateGastoDto {
  @ApiProperty({ description: '`caja_fondo.id` del que sale el gasto' }) @IsInt() @Min(1)
  id_fondo: number;

  @ApiProperty({ example: '2026-11-24' }) @Matches(FECHA_REGEX)
  fecha: string;

  @ApiProperty({ example: 120, description: 'Total pagado (con IGV)' }) @IsNumber({ maxDecimalPlaces: 2 }) @Min(0.01)
  monto: number;

  @ApiProperty({ maxLength: 300 }) @IsString() @MinLength(3) @MaxLength(300)
  descripcion: string;

  @ApiProperty({ description: '`CentroCostos.id`: todo gasto se carga a un centro de costos' }) @IsInt() @Min(1)
  id_centro_costo: number;

  @ApiPropertyOptional({ type: FilaRepartoDto, isArray: true, description: 'Obras y paquetes entre los que se reparte; suman el monto y la primera es la obra principal (manda sobre `id_centro_costo`). Sin él, todo va a `id_centro_costo`' })
  @IsOptional() @IsArray() @ArrayMinSize(1) @ArrayMaxSize(30) @ValidateNested({ each: true }) @Type(() => FilaRepartoDto)
  reparto?: FilaRepartoDto[];

  @ApiPropertyOptional({ description: 'Incidencia de la obra que originó el gasto (solo en el fondo fijo)' }) @IsOptional() @IsInt() @Min(1)
  id_obra_incidencia?: number;

  @ApiProperty({ enum: TIPOS_COMPROBANTE }) @IsIn(TIPOS_COMPROBANTE)
  tipo_comprobante: TipoComprobante;

  @ApiPropertyOptional({ example: 'F001-000123', description: 'Número del comprobante; obligatorio si lo hay' }) @IsOptional() @IsString() @MaxLength(60)
  comprobante?: string;

  @ApiProperty({ enum: MEDIOS_PAGO }) @IsIn(MEDIOS_PAGO)
  medio_pago: MedioPago;

  @ApiPropertyOptional({ description: 'Número de operación de Yape, Plin, tarjeta o transferencia; obligatorio si el medio de pago no es efectivo' }) @IsOptional() @IsString() @MaxLength(40)
  nro_operacion?: string;

  @ApiPropertyOptional({ description: 'Empresa a la que se carga; por defecto la del centro de costos (o la del fondo)' }) @IsOptional() @IsInt() @Min(1)
  id_empresa?: number;

  @ApiPropertyOptional({ description: '`anexos.id` del proveedor, si ya está registrado' }) @IsOptional() @IsInt() @Min(1)
  id_proveedor?: number;

  @ApiPropertyOptional({ example: '20123456789' }) @IsOptional() @IsString() @MaxLength(11)
  proveedor_ruc?: string;

  @ApiPropertyOptional({ description: 'Razón social, nombre del comercio o a quién se pagó' }) @IsOptional() @IsString() @MaxLength(160)
  proveedor_nombre?: string;

  @ApiPropertyOptional({ description: 'Solo facturas; si no se envía se calcula con el 18 %' }) @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0)
  base?: number;

  @ApiPropertyOptional({ description: 'Solo facturas' }) @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0)
  igv?: number;

  @ApiPropertyOptional() @IsOptional() @IsBoolean()
  es_movilidad?: boolean;

  @ApiPropertyOptional({ description: 'Movilidad: de dónde' }) @IsOptional() @IsString() @MaxLength(160)
  origen?: string;

  @ApiPropertyOptional({ description: 'Movilidad: a dónde' }) @IsOptional() @IsString() @MaxLength(160)
  destino_movilidad?: string;

  @ApiPropertyOptional({ description: 'Movilidad: para qué' }) @IsOptional() @IsString() @MaxLength(300)
  motivo_movilidad?: string;

  @ApiPropertyOptional({ maxLength: 300, description: 'Obligatoria si el gasto supera el saldo del fondo' }) @IsOptional() @IsString() @MaxLength(300)
  nota?: string;
}

/** Autorización de Administración para rendir un gasto sin evidencia. */
export class SinEvidenciaDto {
  @ApiProperty({ maxLength: 300 }) @IsString() @MinLength(3) @MaxLength(300)
  nota: string;
}
