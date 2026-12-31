import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsInt, IsNotEmpty, IsOptional, IsString, MaxLength, ValidateNested } from 'class-validator';
import { DESCRIPCION_MAXIMA, UNIDAD_MAXIMA } from './relacionar.js';

export class ImportarItemizadoQueryDto {
  @ApiPropertyOptional({ default: false, description: 'false = solo la vista previa (no escribe nada); true = carga el Presupuesto Base' })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  confirmar?: boolean;
}

export class OpcionHojaDto {
  @ApiProperty() @IsString() @MaxLength(255) nombre: string;
  @ApiProperty() @IsBoolean() incluir: boolean;
  @ApiPropertyOptional({ nullable: true, type: String, description: '`IdpptoFase` del catálogo' })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  id_fase?: string | null;
}

/** Un capítulo del Excel va a uno del catálogo (`id_capitulo`) o a uno que se crea (`nombre_nuevo`). */
export class OpcionCapituloDto {
  @ApiProperty() @IsString() @MaxLength(255) hoja: string;
  @ApiProperty({ description: 'Fila del Excel' }) @IsInt() fila: number;
  @ApiPropertyOptional({ nullable: true, type: String }) @IsOptional() @IsString() @MaxLength(255) id_capitulo?: string | null;
  @ApiPropertyOptional({ nullable: true, type: String }) @IsOptional() @IsString() @MaxLength(255) nombre_nuevo?: string | null;
}

export class OpcionesItemizadoDto {
  @ApiPropertyOptional({ type: () => [OpcionHojaDto] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => OpcionHojaDto)
  hojas?: OpcionHojaDto[];

  @ApiPropertyOptional({ type: () => [OpcionCapituloDto] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(500)
  @ValidateNested({ each: true })
  @Type(() => OpcionCapituloDto)
  capitulos?: OpcionCapituloDto[];

  @ApiPropertyOptional({ description: 'No cargar las partidas en cero que no están en el catálogo' }) @IsOptional() @IsBoolean() omitir_vacias?: boolean;
  @ApiPropertyOptional({ description: 'Quitar lo que ya tiene el presupuesto' }) @IsOptional() @IsBoolean() reemplazar?: boolean;
}

export class EquivalenciaDto {
  @ApiProperty() @IsString() @IsNotEmpty() @MaxLength(DESCRIPCION_MAXIMA) descripcion: string;
  @ApiProperty({ description: 'Vacía si el Excel no la trae' }) @IsString() @MaxLength(UNIDAD_MAXIMA) unidad: string;
  @ApiProperty() @IsInt() id_producto: number;
}
export class GuardarEquivalenciasDto {
  @ApiProperty({ type: () => [EquivalenciaDto] })
  @IsArray()
  @ArrayMaxSize(500)
  @ValidateNested({ each: true })
  @Type(() => EquivalenciaDto)
  equivalencias: EquivalenciaDto[];
}
export class EquivalenciasGuardadasDto {
  @ApiProperty() guardadas: number;
}

// ─── Response ─────────────────────────────────────────────────────────────────

export class OpcionCatalogoDto {
  @ApiProperty() id: string;
  @ApiProperty() nombre: string;
}
export class PartidaSugeridaDto extends OpcionCatalogoDto {
  @ApiProperty({ description: 'Capítulos de la hoja que ya tiene' }) coinciden: number;
}
export class ProductoItemizadoDto {
  @ApiProperty() id: number;
  @ApiProperty() codigo: string;
  @ApiProperty() descripcion: string;
  @ApiPropertyOptional({ nullable: true, type: String, description: 'Decide su paquete de Procura' }) categoria: string | null;
}
export class CapituloItemizadoDto {
  @ApiProperty() fila: number;
  @ApiProperty() numero: string;
  @ApiProperty() nombre: string;
  @ApiProperty() partidas: number;
  @ApiProperty() con_cantidad: number;
  @ApiProperty() importe: number;
  @ApiPropertyOptional({ nullable: true, type: String }) id_capitulo: string | null;
  @ApiPropertyOptional({ nullable: true, type: String }) nombre_nuevo: string | null;
  @ApiProperty({ type: () => [OpcionCatalogoDto] }) sugerencias: OpcionCatalogoDto[];
}
export class FilaFueraDto {
  @ApiProperty() fila: number;
  @ApiProperty() descripcion: string;
  @ApiProperty() importe: number;
}
export class HojaItemizadoDto {
  @ApiProperty() nombre: string;
  @ApiProperty() incluir: boolean;
  @ApiPropertyOptional({ nullable: true, type: String, description: 'Por qué no se propone cargarla' }) motivo: string | null;
  @ApiPropertyOptional({ nullable: true, type: String }) id_fase: string | null;
  @ApiProperty({ type: () => [PartidaSugeridaDto], description: 'Partidas del catálogo que ya tienen capítulos de esta hoja' }) sugerencias: PartidaSugeridaDto[];
  @ApiPropertyOptional({ nullable: true, type: Number, description: '«COSTO DIRECTO» del Excel' }) total_excel: number | null;
  @ApiProperty({ description: 'Suma de sus filas' }) total_filas: number;
  @ApiProperty({ type: () => [FilaFueraDto], description: 'Filas con importe que la fórmula del total deja fuera' }) fuera_del_total: FilaFueraDto[];
  @ApiProperty({ type: () => [CapituloItemizadoDto] }) capitulos: CapituloItemizadoDto[];
  @ApiProperty({ type: () => [OpcionCatalogoDto], description: 'Capítulos del catálogo de la partida elegida' }) catalogo: OpcionCatalogoDto[];
  @ApiProperty({ type: [String] }) avisos: string[];
  @ApiProperty({ type: [String] }) errores: string[];
}
export class DescripcionItemizadoDto {
  @ApiProperty() clave: string;
  @ApiProperty() descripcion: string;
  @ApiProperty() unidad: string;
  @ApiProperty({ description: 'Falso: la unidad no está en el catálogo y se usa la del producto' }) unidad_reconocida: boolean;
  @ApiProperty({ description: 'Filas del Excel con esta descripción' }) veces: number;
  @ApiProperty({ description: 'Alguna de sus filas tiene cantidad' }) con_cantidad: boolean;
  @ApiProperty() importe: number;
  @ApiPropertyOptional({ nullable: true, type: () => ProductoItemizadoDto }) producto: ProductoItemizadoDto | null;
  @ApiPropertyOptional({ nullable: true, enum: ['IGUAL', 'RECORDADA'] }) origen: 'IGUAL' | 'RECORDADA' | null;
  @ApiProperty({ type: () => [ProductoItemizadoDto] }) sugerencias: ProductoItemizadoDto[];
}
export class ExistenteItemizadoDto {
  @ApiProperty() partidas: number;
  @ApiProperty() capitulos: number;
  @ApiProperty() items: number;
}
export class VistaPreviaItemizadoDto {
  @ApiProperty() archivo: string;
  @ApiProperty({ type: () => [HojaItemizadoDto] }) hojas: HojaItemizadoDto[];
  @ApiProperty({ type: () => [OpcionCatalogoDto], description: 'Partidas del catálogo que admite el presupuesto' }) fases: OpcionCatalogoDto[];
  @ApiProperty({ type: () => [DescripcionItemizadoDto], description: 'Descripciones distintas de las hojas que se cargan' }) descripciones: DescripcionItemizadoDto[];
  @ApiProperty({ type: () => ExistenteItemizadoDto, description: 'Lo que ya tiene el presupuesto y se reemplazaría' }) existente: ExistenteItemizadoDto;
  @ApiProperty({ type: [String], description: 'Impiden cargar: lo que tiene el presupuesto no se puede reemplazar' }) bloqueos: string[];
  @ApiProperty({ type: [String], description: 'Lo que falta resolver para cargar' }) pendientes: string[];
  @ApiProperty({ type: [String], description: 'Capítulos del Excel que se juntan en uno' }) unidos: string[];
  @ApiProperty({ description: 'Partidas que se cargan' }) partidas: number;
  @ApiProperty({ description: 'Partidas en cero que no se cargan' }) omitidas: number;
  @ApiProperty({ description: 'Costo directo que quedará en el sistema' }) total: number;
  @ApiProperty() importado: boolean;
}
