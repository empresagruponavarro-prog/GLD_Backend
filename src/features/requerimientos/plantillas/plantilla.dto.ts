import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsInt, IsNumber, IsOptional, IsString, Max, MaxLength, Min, MinLength, ValidateNested } from 'class-validator';

const recortar = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

export class LineaPlantillaDto {
  @ApiProperty() @IsInt() @Type(() => Number) id_producto: number;
  @ApiPropertyOptional({ nullable: true, description: 'Título del cuadro al que pertenece (RN-71)' })
  @IsOptional() @IsInt() @Type(() => Number)
  id_grupo?: number | null;
  @ApiPropertyOptional({ nullable: true, description: 'Mientras se arma puede faltar: la plantilla se ve «Incompleta» y no se usa en una obra (RN-34)' })
  @IsOptional() @IsNumber({ maxDecimalPlaces: 4 }) @Min(0.0001) @Max(1_000_000) @Type(() => Number)
  cantidad?: number | null;
  @ApiPropertyOptional({ description: 'Lo que retorna al almacén: sale como préstamo (RN-74)' })
  @IsOptional() @IsBoolean()
  retorna?: boolean;
}

export class CrearPlantillaDto {
  @ApiProperty({ description: 'Cliente (anexo) cuyas obras la usan' }) @IsInt() @Type(() => Number) id_cliente: number;
  @ApiProperty({ description: '1 = check list de inicio de obra, 2 = materiales de la tienda, 3 = activos y acabados (RN-80)' })
  @IsInt() @Min(1) @Max(20) @Type(() => Number)
  numero_envio: number;
  @ApiProperty() @IsString() @MinLength(1) @MaxLength(120) @Transform(recortar) nombre: string;
  @ApiProperty({ type: [LineaPlantillaDto] })
  @IsArray() @ArrayMaxSize(500) @ValidateNested({ each: true }) @Type(() => LineaPlantillaDto)
  lineas: LineaPlantillaDto[];
}

export class ActualizarPlantillaDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @MinLength(1) @MaxLength(120) @Transform(recortar) nombre?: string;
  @ApiPropertyOptional({ description: 'false = la plantilla deja de ofrecerse al programar envíos' }) @IsOptional() @IsBoolean() activa?: boolean;
  @ApiPropertyOptional({
    type: [LineaPlantillaDto],
    description: 'Reemplaza la lista. Los productos que se conservan mantienen su proveedor y precio; estos solo cambian con `PUT :id/precios` (operaciones.logistica)',
  })
  @IsOptional() @IsArray() @ArrayMaxSize(500) @ValidateNested({ each: true }) @Type(() => LineaPlantillaDto)
  lineas?: LineaPlantillaDto[];
}

export class PrecioLineaPlantillaDto {
  @ApiProperty() @IsInt() @Type(() => Number) id_producto: number;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @IsInt() @Type(() => Number) id_proveedor?: number | null;
  @ApiPropertyOptional({ nullable: true, description: 'Precio unitario sin IGV' })
  @IsOptional() @IsNumber({ maxDecimalPlaces: 4 }) @Min(0) @Max(100_000_000) @Type(() => Number)
  precio?: number | null;
}

export class PreciosPlantillaDto {
  @ApiProperty({ type: [PrecioLineaPlantillaDto] })
  @IsArray() @ArrayMaxSize(500) @ValidateNested({ each: true }) @Type(() => PrecioLineaPlantillaDto)
  lineas: PrecioLineaPlantillaDto[];
}

export class ListarPlantillasQueryDto {
  @ApiPropertyOptional() @IsOptional() @IsInt() @Type(() => Number) id_cliente?: number;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Type(() => Number) numero_envio?: number;
  @ApiPropertyOptional({ description: 'true = también las inactivas' }) @IsOptional() @Transform(({ value }) => value === true || value === 'true') @IsBoolean() incluir_inactivas?: boolean;
}

export interface LineaPlantillaRespuesta {
  id: number;
  id_producto: number;
  codigo: string;
  descripcion: string;
  unidad: string;
  id_grupo: number | null;
  grupo: string | null;
  cantidad: string | null;
  retorna: boolean;
  id_proveedor: number | null;
  proveedor: string | null;
  precio: string | null;
  orden: number;
}

export interface PlantillaRespuesta {
  id: number;
  id_cliente: number;
  cliente: string;
  numero_envio: number;
  nombre: string;
  activa: boolean;
  estado: 'COMPLETA' | 'INCOMPLETA';
  total_lineas: number;
  lineas_sin_cantidad: number;
  lineas_sin_precio: number;
  lineas?: LineaPlantillaRespuesta[];
}
