import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsIn, IsInt, IsNumber, IsOptional, IsString, Matches, Max, MaxLength, Min, ValidateNested } from 'class-validator';

const recortar = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
const FECHA = /^\d{4}-\d{2}-\d{2}$/;

export class LineaDespachoDto {
  @ApiProperty({ description: 'Línea del envío (`lineas[].id` del detalle del envío)' }) @IsInt() @Type(() => Number) id_envio_detalle: number;
  @ApiProperty({ description: 'Cantidad a despachar; no puede superar lo pendiente de la línea' })
  @IsNumber({ maxDecimalPlaces: 4 }) @Min(0.0001) @Max(1_000_000) @Type(() => Number)
  cantidad: number;
}

export class DespacharSalidaDto {
  @ApiProperty({ description: 'Almacén del que sale' }) @IsInt() @Type(() => Number) id_almacen: number;
  @ApiPropertyOptional({ example: '2026-12-20', description: 'Por defecto, hoy en Lima' }) @IsOptional() @Matches(FECHA, { message: 'fecha debe ser YYYY-MM-DD' }) fecha?: string;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Type(() => Number) id_recibido_por?: number;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Type(() => Number) id_solicitado_por?: number;
  @ApiPropertyOptional({ description: 'Trabajador (o contratista) a quien se entrega' }) @IsOptional() @IsInt() @Type(() => Number) id_entregado_a?: number;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(300) @Transform(recortar) motivo_trabajo?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) @Transform(recortar) observaciones?: string;
  @ApiPropertyOptional({ type: [LineaDespachoDto], description: 'Sin ellas, sale todo lo pendiente (lo que no retorna)' })
  @IsOptional() @IsArray() @ArrayMaxSize(500) @ValidateNested({ each: true }) @Type(() => LineaDespachoDto)
  lineas?: LineaDespachoDto[];
}

export class DespacharPrestamoDto {
  @ApiProperty({ description: 'Almacén del que sale lo prestado' }) @IsInt() @Type(() => Number) id_almacen: number;
  @ApiPropertyOptional({ description: 'Trabajador que responde por lo prestado; por defecto el residente de la obra' }) @IsOptional() @IsInt() @Type(() => Number) id_responsable?: number;
  @ApiPropertyOptional({ example: '2026-12-20' }) @IsOptional() @Matches(FECHA, { message: 'fecha_prestamo debe ser YYYY-MM-DD' }) fecha_prestamo?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) @Transform(recortar) observaciones?: string;
  @ApiPropertyOptional({ type: [LineaDespachoDto], description: 'Sin ellas, sale todo lo pendiente que retorna' })
  @IsOptional() @IsArray() @ArrayMaxSize(500) @ValidateNested({ each: true }) @Type(() => LineaDespachoDto)
  lineas?: LineaDespachoDto[];
}

export class IngresoClienteDto {
  @ApiProperty({ description: 'Almacén al que ingresa el material del cliente' }) @IsInt() @Type(() => Number) id_almacen: number;
  @ApiPropertyOptional({ example: '2026-12-20' }) @IsOptional() @Matches(FECHA, { message: 'fecha debe ser YYYY-MM-DD' }) fecha?: string;
  @ApiPropertyOptional({ description: 'Guía o vale del cliente' }) @IsOptional() @IsString() @MaxLength(50) @Transform(recortar) documento_referencia?: string;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Type(() => Number) id_recibido_por?: number;
  @ApiPropertyOptional({ type: [LineaDespachoDto], description: 'Sin ellas, ingresa todo lo pendiente de ingresar' })
  @IsOptional() @IsArray() @ArrayMaxSize(500) @ValidateNested({ each: true }) @Type(() => LineaDespachoDto)
  lineas?: LineaDespachoDto[];
}

export const DESTINOS_PRESTAMO = ['VOLVIO', 'OTRA_OBRA', 'NO_RETORNO'] as const;
export const CONDICIONES_VUELTA = ['OPERATIVO', 'NO_OPERATIVO', 'CON_FALTANTES', 'DANADO'] as const;

export class DestinoPrestamoDto {
  @ApiProperty({ description: 'Línea del préstamo (`GET …/retornos`)' }) @IsInt() @Type(() => Number) id_prestamo_detalle: number;
  @ApiProperty({ description: 'Cantidad a la que se le da este destino; no puede superar lo pendiente' })
  @IsNumber({ maxDecimalPlaces: 4 }) @Min(0.0001) @Max(1_000_000) @Type(() => Number)
  cantidad: number;
  @ApiProperty({ enum: DESTINOS_PRESTAMO, description: 'VOLVIO = vuelve al almacén; OTRA_OBRA = pasa como préstamo a otra obra; NO_RETORNO = se da de baja (con motivo)' })
  @IsIn(DESTINOS_PRESTAMO)
  destino: (typeof DESTINOS_PRESTAMO)[number];
  @ApiPropertyOptional({ enum: CONDICIONES_VUELTA, description: 'Solo VOLVIO; por defecto OPERATIVO' }) @IsOptional() @IsIn(CONDICIONES_VUELTA) condicion?: (typeof CONDICIONES_VUELTA)[number];
  @ApiPropertyOptional({ description: 'Obligatorio con OTRA_OBRA: la obra que lo recibe' }) @IsOptional() @IsInt() @Type(() => Number) id_centro_costo_destino?: number;
  @ApiPropertyOptional({ description: 'Con OTRA_OBRA: quien responde en la obra destino; por defecto quien respondía en esta' }) @IsOptional() @IsInt() @Type(() => Number) id_responsable_destino?: number;
  @ApiPropertyOptional({ description: 'Con OTRA_OBRA: días autorizados del préstamo nuevo (por defecto 30)' }) @IsOptional() @IsInt() @Min(1) @Max(1000) @Type(() => Number) dias_autorizados?: number;
  @ApiPropertyOptional({ description: 'Obligatorio con NO_RETORNO' }) @IsOptional() @IsString() @MaxLength(500) @Transform(recortar) motivo?: string;
  @ApiPropertyOptional({ example: '2026-12-20', description: 'Por defecto, hoy en Lima' }) @IsOptional() @Matches(FECHA, { message: 'fecha debe ser YYYY-MM-DD' }) fecha?: string;
}

export interface LineaPendienteDespacho {
  id_envio_detalle: number;
  id_producto: number;
  codigo: string;
  descripcion: string;
  unidad: string;
  pendiente: string;
  stock_disponible: string;
}

export interface PendientesEnvio {
  id_envio: number;
  numero: number;
  estado: string;
  origen: 'EMPRESA' | 'CLIENTE';
  id_centro_costo: number;
  /** Subfase del paquete a la que se carga la PECOSA. */
  id_ppto_detalle_categoria: number | null;
  /** Lo que sale con PECOSA. */
  salida: LineaPendienteDespacho[];
  /** Lo que retorna: sale como préstamo (RN-74). */
  prestamo: LineaPendienteDespacho[];
  /** Material del cliente por ingresar al almacén (RN-46). */
  ingreso: LineaPendienteDespacho[];
}

export interface RetornoEnvio {
  id_prestamo: number;
  prestamo: string;
  id_prestamo_detalle: number;
  id_producto: number;
  codigo: string;
  descripcion: string;
  cantidad: string;
  devuelta: string;
  pendiente: string;
  fecha_prevista_retorno: string;
  estado_prestamo: string;
  destinos: Array<{ id: number; condicion: string; cantidad: string; fecha: string; observaciones: string | null; id_prestamo_destino: number | null }>;
}
