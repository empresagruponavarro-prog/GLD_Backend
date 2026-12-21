import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsInt, IsNotEmpty, IsOptional, IsString, Matches, MaxLength, Min } from 'class-validator';

const recortar = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

export class ActividadDto {
  @ApiProperty() id: number;
  @ApiProperty({ example: 'OBRA_CIVIL' }) codigo: string;
  @ApiProperty({ example: 'Obra civil' }) nombre: string;
  @ApiProperty({ description: 'Trabajo de un tercero (Liderman, Cold Import…)' }) de_terceros: boolean;
  @ApiProperty({ description: 'Una de las 13 del cuadro: toda obra nace con ella' }) de_cuadro: boolean;
  @ApiProperty() orden: number;
  @ApiProperty() activo: boolean;
  @ApiProperty({ type: [Number], description: 'Categorías cuyo paquete avanza esta actividad (la equivalencia de cada una)' }) categorias: number[];
  @ApiProperty({ type: [Number], description: 'Categorías cuyo paquete también la promedia, aunque no sea su equivalencia (RN-31)' }) categorias_generales: number[];
}

export class CreateActividadDto {
  @ApiProperty({ example: 'PINTURA_EXTERIOR' })
  @IsString()
  @Matches(/^[A-Z0-9_]+$/, { message: 'El código solo lleva letras mayúsculas, números y guion bajo' })
  @MaxLength(30)
  codigo: string;
  @ApiProperty() @IsString() @IsNotEmpty() @MaxLength(80) @Transform(recortar) nombre: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() de_terceros?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(0) @Type(() => Number) orden?: number;
}

export class UpdateActividadDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @IsNotEmpty() @MaxLength(80) @Transform(recortar) nombre?: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() de_terceros?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() activo?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(0) @Type(() => Number) orden?: number;
}

export class EquivalenciaDto {
  @ApiProperty() id_categoria: number;
  @ApiProperty({ example: 'CONS' }) codigo: string;
  @ApiProperty({ nullable: true }) descripcion: string | null;
  @ApiProperty({ description: 'Actividad que avanza el paquete de esta categoría; si no tiene, va a «Otros»' }) id_actividad: number;
  @ApiProperty({ description: 'false = no tiene equivalencia propia y cae en «Otros»' }) definida: boolean;
}

export class AsignarEquivalenciaDto {
  @ApiProperty() @IsInt() @Type(() => Number) id_actividad: number;
}

export class AsignarGeneralesDto {
  @ApiProperty({ type: [Number] }) @IsArray() @ArrayMaxSize(200) @IsInt({ each: true }) @Type(() => Number) ids_categoria: number[];
}
