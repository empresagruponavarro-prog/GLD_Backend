import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsIn, IsInt, IsNumber, IsOptional, IsString, Max, MaxLength, Min, ValidateNested } from 'class-validator';
import { SemanaCalendarioDto } from '../avance/avance.dto.js';

const recortar = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

export class LineaAvanceActividadDto {
  @ApiProperty() @IsInt() @Type(() => Number) idActividad: number;
  @ApiProperty({ nullable: true, description: 'Avance **acumulado** de la actividad al cierre de la semana, de 0 a 100. null borra el dato.' })
  @IsOptional()
  avance: number | null;
  @ApiPropertyOptional({ description: 'Lo que se hará en la actividad (se muestra junto al avance)' })
  @IsOptional() @IsString() @MaxLength(500) @Transform(recortar)
  actividadesARealizar?: string | null;
  @ApiPropertyOptional({ description: 'Obligatorio si el acumulado baja respecto de la semana anterior (409 AVANCE_DISMINUYE)' })
  @IsOptional() @IsString() @MaxLength(300) @Transform(recortar)
  motivoCorreccion?: string | null;
}

export class GuardarAvanceActividadesDto {
  @ApiProperty({ type: [LineaAvanceActividadDto] })
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(100) @ValidateNested({ each: true }) @Type(() => LineaAvanceActividadDto)
  lineas: LineaAvanceActividadDto[];
}

export class ActividadConfigDto {
  @ApiProperty() @IsInt() @Type(() => Number) idActividad: number;
  @ApiPropertyOptional({ description: 'Peso en el promedio de la obra; por defecto 1 (RN-27)' })
  @IsOptional() @IsNumber() @Min(0.01) @Max(1000) @Type(() => Number)
  peso?: number;
}

export class ConfigurarActividadesDto {
  @ApiProperty({ enum: ['PARTIDAS', 'ACTIVIDADES'], description: 'Con qué se calcula el avance oficial de la obra (Curva S, portafolio, Gerencia)' })
  @IsIn(['PARTIDAS', 'ACTIVIDADES'])
  modoAvance: 'PARTIDAS' | 'ACTIVIDADES';
  @ApiPropertyOptional({ type: [ActividadConfigDto], description: 'Las actividades de la obra. Sin ellas, queda lo que ya tenía o las de por defecto (RN-70)' })
  @IsOptional() @IsArray() @ArrayMaxSize(100) @ValidateNested({ each: true }) @Type(() => ActividadConfigDto)
  actividades?: ActividadConfigDto[];
}

export class ActividadesDePaqueteDto {
  @ApiProperty({ type: [Number], description: 'Actividades que promedia el paquete en esta obra; vacío = vuelve a lo que dice la tabla de equivalencias' })
  @IsArray() @ArrayMaxSize(30) @IsInt({ each: true }) @Type(() => Number)
  idsActividad: number[];
}

export class PaqueteActividadDto {
  @ApiProperty() id: number;
  @ApiProperty() codigo: string;
  @ApiProperty() nombre: string;
}

export class ActividadObraDto {
  @ApiProperty() id_actividad: number;
  @ApiProperty({ example: 'OBRA_CIVIL' }) codigo: string;
  @ApiProperty() nombre: string;
  @ApiProperty() de_terceros: boolean;
  @ApiProperty() peso: number;
  /** Acumulado de cada semana (1-16); null = sin reportar. */
  @ApiProperty({ type: [Number], nullable: true }) avance: (number | null)[];
  @ApiProperty({ type: [Number], nullable: true, description: 'RN-32: acumulado que dan los envíos despachados («Implementación de tienda»); null si la actividad no avanza sola. Lo escrito a mano manda' }) avance_automatico: (number | null)[] | null;
  @ApiProperty({ type: [String], nullable: true }) actividades_a_realizar: (string | null)[];
  @ApiProperty({ description: 'Último acumulado informado (0-100)' }) real_acumulado: number;
  @ApiProperty({ type: [PaqueteActividadDto], description: 'Paquetes del presupuesto aprobado cuyo avance promedia esta actividad' }) paquetes: PaqueteActividadDto[];
}

export class PaqueteConActividadesDto extends PaqueteActividadDto {
  @ApiProperty({ type: [Number] }) ids_actividad: number[];
  @ApiProperty({ description: 'Las actividades las cambió la obra (no salen de la tabla de equivalencias)' }) propias: boolean;
  @ApiProperty({ nullable: true, description: 'Promedio de sus actividades al último dato (RN-79)' }) avance: number | null;
}

export class DisponibleDto {
  @ApiProperty() id: number;
  @ApiProperty() codigo: string;
  @ApiProperty() nombre: string;
  @ApiProperty() de_terceros: boolean;
}

export class AvanceActividadesObraDto {
  @ApiProperty() hoy: string;
  @ApiProperty() inicio_semana_1: string;
  @ApiProperty() semana_en_curso: number;
  @ApiProperty({ type: [SemanaCalendarioDto] }) semanas: SemanaCalendarioDto[];
  @ApiProperty({ enum: ['PARTIDAS', 'ACTIVIDADES'] }) modo_avance: string;
  @ApiProperty({ description: 'Promedio de las actividades al último dato (RN-27)' }) avance_obra: number;
  @ApiProperty({ type: [ActividadObraDto] }) actividades: ActividadObraDto[];
  @ApiProperty({ type: [DisponibleDto], description: 'Actividades del catálogo que la obra aún no tiene' }) disponibles: DisponibleDto[];
  @ApiProperty({ type: [PaqueteConActividadesDto] }) paquetes: PaqueteConActividadesDto[];
}

export class ResultadoAvanceActividadesDto {
  @ApiProperty() semana: number;
  @ApiProperty() lineas: number;
}
