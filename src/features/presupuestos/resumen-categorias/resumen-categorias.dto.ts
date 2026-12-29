import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsArray,
  IsBoolean,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  MaxLength,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';

export class FilaCategoriaInputDto {
  @ApiPropertyOptional({ nullable: true, type: Number, description: 'ID de ppto_DetalleItems si la fila ya existe' })
  @IsOptional()
  @IsInt()
  @Min(1)
  id_item?: number | null;

  @ApiProperty({ example: 10, description: 'ID del catálogo categoria' })
  @IsInt()
  @Min(1)
  id_categoria: number;

  @ApiProperty({ example: 'CIVIL', description: 'Etiqueta o nombre visible de la fila/subfase' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(180)
  etiqueta: string;

  @ApiProperty({ example: 31270.09, description: 'Monto total de la categoría sin IGV (S/)' })
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  monto_sin_igv: number;
}

export class GuardarResumenCategoriasDto {
  @ApiProperty({ type: () => [FilaCategoriaInputDto] })
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => FilaCategoriaInputDto)
  filas: FilaCategoriaInputDto[];

  @ApiPropertyOptional({ description: 'Confirma reemplazar partidas detalladas si el presupuesto ya tenía detalle' })
  @IsOptional()
  @IsBoolean()
  reemplazar?: boolean;

  @ApiPropertyOptional({
    nullable: true,
    type: Number,
    description: 'Monto contractual cerrado con el cliente sin IGV (se guarda en gerencia_comercial de la obra)',
  })
  @ValidateIf((_o, valor) => valor !== undefined && valor !== null)
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  monto_contractual?: number | null;
}

export class CatalogoCategoriaResumenDto {
  @ApiProperty() id: number;
  @ApiProperty() codigo: string;
  @ApiProperty() descripcion: string;
  @ApiProperty() nombre_corto: string;
}

export class FilaResumenCategoriaDto {
  @ApiProperty() id_item: number;
  @ApiProperty() id_subfase: number;
  @ApiProperty() id_categoria: number;
  @ApiProperty() categoria_nombre: string;
  @ApiProperty() etiqueta: string;
  @ApiProperty() monto_sin_igv: string;
  @ApiProperty() monto_con_igv: string;
  @ApiProperty() bloqueada: boolean;
}

export class ResumenCategoriasResponseDto {
  @ApiProperty() id: number;
  @ApiProperty() id_presupuesto: string;
  @ApiProperty() estado_ppto: string;
  @ApiProperty() editable: boolean;
  @ApiProperty() tiene_detalle_avanzado: boolean;
  @ApiProperty({ type: [String] }) bloqueos: string[];
  @ApiProperty({ type: () => [CatalogoCategoriaResumenDto] }) categorias_catalogo: CatalogoCategoriaResumenDto[];
  @ApiProperty({ type: () => [FilaResumenCategoriaDto] }) filas: FilaResumenCategoriaDto[];
  @ApiProperty() total_sin_igv: string;
  @ApiProperty() total_con_igv: string;
  @ApiPropertyOptional({ nullable: true, type: String }) monto_contractual: string | null;
}
