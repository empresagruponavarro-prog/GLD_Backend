import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsInt, IsNumber, IsOptional, IsString, Matches, Max, MaxLength, Min, MinLength, ValidateNested } from 'class-validator';
import type { EstadoEnvio } from './shared/estado-envio.js';

const recortar = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
const FECHA = /^\d{4}-\d{2}-\d{2}$/;

export class ProgramarEnvioDto {
  @ApiPropertyOptional({ enum: ['EMPRESA', 'CLIENTE'], description: 'CLIENTE = material que entrega el cliente: ingresa sin costo y no se compra (RN-46)' })
  @IsOptional() @IsIn(['EMPRESA', 'CLIENTE'])
  origen?: 'EMPRESA' | 'CLIENTE';
  @ApiPropertyOptional({ description: 'Número del envío en la obra (1 = check list, 2 = tienda, 3 = activos). Sin él: el de la plantilla o el siguiente libre' })
  @IsOptional() @IsInt() @Min(1) @Max(50) @Type(() => Number)
  numero?: number;
  @ApiPropertyOptional({ description: 'Plantilla cuya lista se copia (RN-35). Sin ella: la del cliente de la obra para ese número y, si no hay, la de Tambo (RN-81)' })
  @IsOptional() @IsInt() @Type(() => Number)
  id_plantilla?: number;
  @ApiProperty({ example: '2026-12-20' }) @Matches(FECHA, { message: 'fecha_programada debe ser YYYY-MM-DD' }) fecha_programada: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(120) @Transform(recortar) nombre?: string;
}

export class LineaEnvioDto {
  @ApiProperty() @IsInt() @Type(() => Number) id_producto: number;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @IsInt() @Type(() => Number) id_grupo?: number | null;
  @ApiProperty() @IsNumber({ maxDecimalPlaces: 4 }) @Min(0.0001) @Max(1_000_000) @Type(() => Number) cantidad: number;
  @ApiPropertyOptional({ description: 'Lo que sale del stock; el resto se compra. Sin ella, el sistema propone usar primero el stock (RN-37)' })
  @IsOptional() @IsNumber({ maxDecimalPlaces: 4 }) @Min(0) @Type(() => Number)
  cantidad_almacen?: number;
  @ApiPropertyOptional({ description: 'Retorna al almacén: sale como préstamo, no se compra (RN-74)' }) @IsOptional() @IsBoolean() retorna?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(300) @Transform(recortar) observaciones?: string;
}

export class ActualizarEnvioDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @MinLength(1) @MaxLength(120) @Transform(recortar) nombre?: string;
  @ApiPropertyOptional() @IsOptional() @Matches(FECHA, { message: 'fecha_programada debe ser YYYY-MM-DD' }) fecha_programada?: string;
  @ApiPropertyOptional({
    type: [LineaEnvioDto],
    description: 'Reemplaza la lista (cantidades, productos agregados, lo que se quita). Conserva proveedor y precio de los productos que siguen (T-D10)',
  })
  @IsOptional() @IsArray() @ArrayMaxSize(500) @ValidateNested({ each: true }) @Type(() => LineaEnvioDto)
  lineas?: LineaEnvioDto[];
}

export class PrecioLineaEnvioDto {
  @ApiProperty() @IsInt() @Type(() => Number) id_producto: number;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @IsInt() @Type(() => Number) id_proveedor?: number | null;
  @ApiPropertyOptional({ nullable: true, description: 'Precio unitario sin IGV' })
  @IsOptional() @IsNumber({ maxDecimalPlaces: 4 }) @Min(0) @Max(100_000_000) @Type(() => Number)
  precio?: number | null;
}

export class PreciosEnvioDto {
  @ApiProperty({ type: [PrecioLineaEnvioDto] })
  @IsArray() @ArrayMaxSize(500) @ValidateNested({ each: true }) @Type(() => PrecioLineaEnvioDto)
  lineas: PrecioLineaEnvioDto[];
}

export class AprobarEnvioDto {
  @ApiPropertyOptional({ description: 'Trabajador que aprueba; por defecto el vinculado al usuario. No puede ser quien preparó el envío (RN-39)' })
  @IsOptional() @IsInt() @Type(() => Number)
  id_aprobador?: number;
  @ApiPropertyOptional({ description: 'Obligatorio si el costo de los envíos supera el Meta del paquete (RN-44; 409 ENVIO_SOBRE_META)' })
  @IsOptional() @IsString() @MinLength(5) @MaxLength(500) @Transform(recortar)
  motivo_sobre_meta?: string;
}

export class MotivoEnvioDto {
  @ApiProperty() @IsString() @MinLength(5) @MaxLength(500) @Transform(recortar) motivo: string;
}

export interface LineaEnvioRespuesta {
  id: number;
  id_producto: number;
  codigo: string;
  descripcion: string;
  unidad: string;
  id_grupo: number | null;
  grupo: string | null;
  cantidad: string;
  cantidad_almacen: string;
  a_comprar: string;
  retorna: boolean;
  id_proveedor: number | null;
  proveedor: string | null;
  precio: string | null;
  agregado: boolean;
  observaciones: string | null;
  stock_disponible: string;
  recibida: string;
  despachada: string;
  pendiente_de_salida: string;
  /** RN-45: otro paquete ya suministra este grupo. */
  aviso_paquete: { id: number; nombre: string } | null;
}

export interface EnvioRespuesta {
  id: number;
  id_centro_costo: number;
  numero: number;
  nombre: string;
  origen: 'EMPRESA' | 'CLIENTE';
  id_plantilla: number | null;
  fecha_programada: string;
  estado: EstadoEnvio;
  total_lineas: number;
  monto_a_comprar: string;
  preparado_por: string | null;
  aprobado_por: string | null;
  aprobado_en: string | null;
  motivo_cierre: string | null;
  motivo_anulacion: string | null;
  lineas?: LineaEnvioRespuesta[];
  requerimientos?: Array<{ id: number; numero: string; id_proveedor: number | null }>;
  documentos?: Array<{ id: number; numero: string; clase: string; estado: string; id_proveedor: number | null }>;
}
