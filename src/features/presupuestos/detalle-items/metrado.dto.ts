import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { UpsertPartidaItemDto } from '../plantillas-items/plantillas-items.dto.js';
import {
  CLASES_LINEA_METRADO,
  TIPOS_CALCULO_METRADO,
  type ClaseLineaMetrado,
  type TipoCalculoMetrado,
} from '../shared/metrado.js';

// Los decimales (4 en las medidas, 2 en el factor) los revisa `cantidadDeMetrado`: `maxDecimalPlaces` de class-validator falla con 1e-7.
const MEDIDA_MAXIMA = 999_999;
const LINEAS_MAXIMAS = 500;

// ─── Request ──────────────────────────────────────────────────────────────────

export class MetradoLineaDto {
  @ApiProperty({ enum: CLASES_LINEA_METRADO, description: 'GRUPO = título con subtotal; MEDIDA = se multiplica; DIRECTO = parcial escrito a mano' })
  @IsIn(CLASES_LINEA_METRADO)
  clase: ClaseLineaMetrado;

  @ApiPropertyOptional({ example: 'MURO DE SOGA', description: 'Obligatoria en un GRUPO' })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  descripcion?: string | null;

  @ApiPropertyOptional({ nullable: true, type: Number, description: 'N.º de veces; vacío vale 1 (en CONTEO es la medida)' })
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(MEDIDA_MAXIMA)
  veces?: number | null;

  @ApiPropertyOptional({ nullable: true, type: Number, example: 8.45, description: 'Metros lineales' })
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(MEDIDA_MAXIMA)
  largo?: number | null;

  @ApiPropertyOptional({ nullable: true, type: Number })
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(MEDIDA_MAXIMA)
  ancho?: number | null;

  @ApiPropertyOptional({ nullable: true, type: Number, example: 3.13, description: 'Altura o espesor' })
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(MEDIDA_MAXIMA)
  alto?: number | null;

  @ApiPropertyOptional({ nullable: true, type: Number, description: 'Solo en DIRECTO' })
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(MEDIDA_MAXIMA)
  parcial_directo?: number | null;

  @ApiPropertyOptional({ default: false, description: 'Resta en lugar de sumar (puertas, vanos)' })
  @IsOptional()
  @IsBoolean()
  es_descuento?: boolean;
}

export class MetradoItemDto {
  @ApiProperty({ enum: TIPOS_CALCULO_METRADO, description: 'LONGITUD = largo; AREA = largo × alto; VOLUMEN = largo × ancho × alto; CONTEO = N.º de veces' })
  @IsIn(TIPOS_CALCULO_METRADO)
  tipo_calculo: TipoCalculoMetrado;

  @ApiPropertyOptional({ nullable: true, type: String, example: 'FACTOR DE ESPONJAMIENTO' })
  @IsOptional()
  @IsString()
  @MaxLength(80)
  factor_nombre?: string | null;

  @ApiPropertyOptional({ default: 100, example: 110, description: 'En porcentaje: 110 = × 1.10; por defecto 100, que no altera el cálculo' })
  @IsOptional()
  @IsNumber()
  @Min(0.01)
  @Max(1000)
  factor_porcentaje?: number;

  @ApiProperty({ type: () => [MetradoLineaDto] })
  @IsArray()
  @ArrayMaxSize(LINEAS_MAXIMAS)
  @ValidateNested({ each: true })
  @Type(() => MetradoLineaDto)
  lineas: MetradoLineaDto[];
}

/** Ítem de un presupuesto (los de plantilla no llevan metrado, RN-12). */
export class UpsertPptoItemDto extends UpsertPartidaItemDto {
  @ApiPropertyOptional({
    nullable: true,
    type: () => MetradoItemDto,
    description:
      'Plan 21: hoja de metrados. Con hoja, la `Cantidad` es siempre su total y se ignora la enviada. Ausente = la hoja no se toca; null = se quita y vale la `Cantidad` enviada',
  })
  @IsOptional()
  @ValidateNested()
  @Type(() => MetradoItemDto)
  metrado?: MetradoItemDto | null;
}

/** Lote completo de ítems de una subfase del presupuesto: lo que no venga se elimina. */
export class SyncPptoItemsDto {
  @ApiProperty({ type: () => [UpsertPptoItemDto] })
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => UpsertPptoItemDto)
  items: UpsertPptoItemDto[];
}

// ─── Response ─────────────────────────────────────────────────────────────────

export class MetradoLineaResponseDto {
  @ApiProperty({ enum: CLASES_LINEA_METRADO }) clase: ClaseLineaMetrado;
  @ApiProperty() descripcion: string;
  @ApiProperty({ nullable: true, type: Number }) veces: number | null;
  @ApiProperty({ nullable: true, type: Number }) largo: number | null;
  @ApiProperty({ nullable: true, type: Number }) ancho: number | null;
  @ApiProperty({ nullable: true, type: Number }) alto: number | null;
  @ApiProperty({ nullable: true, type: Number }) parcial_directo: number | null;
  @ApiProperty() es_descuento: boolean;
  @ApiProperty({ description: 'Calculado; un descuento es negativo y en un GRUPO es el subtotal' }) parcial: number;
  @ApiProperty({ description: 'Le falta una medida: vale 0' }) incompleta: boolean;
}

export class MetradoResponseDto {
  @ApiProperty({ enum: TIPOS_CALCULO_METRADO }) tipo_calculo: TipoCalculoMetrado;
  @ApiProperty({ nullable: true, type: String }) factor_nombre: string | null;
  @ApiProperty() factor_porcentaje: number;
  @ApiProperty({ type: () => [MetradoLineaResponseDto] }) lineas: MetradoLineaResponseDto[];
  @ApiProperty({ description: 'Suma de los parciales, antes del factor' }) subtotal: number;
  @ApiProperty({ description: 'Subtotal × factor, a 2 decimales: la `Cantidad` del ítem' }) total: number;
  @ApiProperty() incompletas: number;
  @ApiProperty() usuario: string;
  @ApiProperty() updated_at: string;
}

export class MetradoItemResponseDto {
  @ApiProperty() id_item: number;
  @ApiProperty({ enum: TIPOS_CALCULO_METRADO, description: 'El que se propone por la unidad del ítem' }) tipo_sugerido: TipoCalculoMetrado;
  @ApiProperty({ nullable: true, type: () => MetradoResponseDto, description: 'null = el ítem no tiene metrado' }) metrado: MetradoResponseDto | null;
}

/** Ítem con su hoja, tal como se entrega: sin precios (RN-14). */
export class ItemMetradoDto {
  @ApiProperty({ description: '`ppto_DetalleItems.id`' }) id: number;
  @ApiProperty({ nullable: true, type: String }) numero: string | null;
  @ApiProperty() codigo: string;
  @ApiProperty() descripcion: string;
  @ApiProperty() unidad: string;
  @ApiProperty({ nullable: true, type: Number }) id_fase: number | null;
  @ApiProperty() fase: string;
  @ApiProperty() id_subfase: number;
  @ApiProperty() subfase: string;
  @ApiProperty({ nullable: true, type: Number }) id_paquete: number | null;
  @ApiProperty({ nullable: true, type: String }) paquete: string | null;
  @ApiProperty({ type: () => MetradoResponseDto }) metrado: MetradoResponseDto;
}

export class MetradosPresupuestoResponseDto {
  @ApiProperty() id: number;
  @ApiProperty({ nullable: true, type: String }) id_presupuesto: string | null;
  @ApiProperty() estado_ppto: string;
  @ApiProperty() numero_version: number;
  @ApiProperty({ nullable: true, type: String }) proyecto: string | null;
  @ApiProperty({ nullable: true, type: String }) centro_costo: string | null;
  @ApiProperty({ nullable: true, type: String }) cliente: string | null;
  @ApiProperty({ description: 'Ítems del presupuesto que no tienen hoja: su cantidad se escribió a mano' }) items_sin_metrado: number;
  @ApiProperty({ type: () => [ItemMetradoDto] }) items: ItemMetradoDto[];
}
