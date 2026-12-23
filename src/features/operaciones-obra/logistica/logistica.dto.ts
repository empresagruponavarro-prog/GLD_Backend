import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsBoolean, IsInt, IsOptional, IsString, Matches, Max, MaxLength, Min, MinLength } from 'class-validator';
import { COLORES_HITO, TIPOS_HITO, type ColorHito, type TipoHito } from './hitos.js';

const recortar = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
const FECHA = /^\d{4}-\d{2}-\d{2}$/;

export class HitoLogisticaDto {
  @ApiProperty() id: number;
  @ApiProperty({ example: 'PORCELANATO' }) codigo: string;
  @ApiProperty() nombre: string;
  @ApiProperty({ enum: TIPOS_HITO, description: 'ENTREGA y ENVIO se llenan solos; MANUAL lo anota Logística' }) tipo: TipoHito;
  @ApiProperty({ nullable: true, type: Number, description: 'Solo en los envíos: su número en la obra' }) numero_envio: number | null;
  @ApiProperty() orden: number;
  @ApiProperty() activo: boolean;
}

export class CeldaHitoDto {
  @ApiProperty({ nullable: true, type: String }) fecha_programada: string | null;
  @ApiProperty({ nullable: true, type: String }) cerrado_en: string | null;
  @ApiProperty({ enum: COLORES_HITO, description: 'Gris cerrado, verde en fecha, rojo vencido, blanco sin programar (RN-58)' }) color: ColorHito;
  @ApiProperty({ description: 'La llena el sistema: no se edita' }) automatico: boolean;
  @ApiProperty({ description: 'Envío sin aprobar al que le falta proveedor o precio' }) por_definir_precios: boolean;
  @ApiProperty({ nullable: true, type: String }) observaciones: string | null;
}

export class FilaLogisticaDto {
  @ApiProperty() id_centro_costo: number;
  @ApiProperty({ nullable: true, type: String }) codigo_obra: string | null;
  @ApiProperty({ nullable: true, type: String }) centro_costo: string | null;
  @ApiProperty({ nullable: true, type: String }) cliente: string | null;
  @ApiProperty({ nullable: true, type: String }) estado_obra: string | null;
  @ApiProperty({ type: 'object', additionalProperties: { $ref: '#/components/schemas/CeldaHitoDto' }, description: 'Por id de hito' }) celdas: Record<string, CeldaHitoDto>;
}

export class CuadroLogisticaDto {
  @ApiProperty() hoy: string;
  @ApiProperty({ type: [HitoLogisticaDto] }) hitos: HitoLogisticaDto[];
  @ApiProperty({ type: [FilaLogisticaDto] }) obras: FilaLogisticaDto[];
}

export class GuardarHitoObraDto {
  @ApiPropertyOptional({ nullable: true, example: '2026-12-30', description: 'Sin enviarla no cambia; `null` la quita' })
  @IsOptional() @Matches(FECHA, { message: 'fecha_programada debe ser YYYY-MM-DD' })
  fecha_programada?: string | null;
  @ApiPropertyOptional({ nullable: true, example: '2026-12-20', description: 'Cuándo se cerró el hito («Cerrado»); no puede ser futura. `null` lo reabre' })
  @IsOptional() @Matches(FECHA, { message: 'cerrado_en debe ser YYYY-MM-DD' })
  cerrado_en?: string | null;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @IsString() @MaxLength(300) @Transform(recortar)
  observaciones?: string | null;
}

export class CrearHitoDto {
  @ApiProperty({ example: 'Cámara de frío' }) @IsString() @MinLength(2) @MaxLength(120) @Transform(recortar) nombre: string;
}

export class ActualizarHitoDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @MinLength(2) @MaxLength(120) @Transform(recortar) nombre?: string;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(0) @Max(1000) orden?: number;
  @ApiPropertyOptional({ description: 'Un hito con datos se desactiva, no se borra' }) @IsOptional() @IsBoolean() activo?: boolean;
}
