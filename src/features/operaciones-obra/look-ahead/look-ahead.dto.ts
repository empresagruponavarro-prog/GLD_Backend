import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, Matches } from 'class-validator';

export class LookAheadQueryDto {
  @ApiPropertyOptional({ example: '2026-10-19', description: 'Cualquier fecha de la semana que se quiere ver (YYYY-MM-DD); por defecto la semana de hoy en Lima' })
  @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'semana debe ser YYYY-MM-DD' })
  semana?: string;

  @ApiPropertyOptional({ example: '2026-10-21', description: 'Fecha de hoy para el cálculo (YYYY-MM-DD); solo para pruebas' })
  @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'hoy debe ser YYYY-MM-DD' })
  hoy?: string;
}

export class LookAheadActividadDto {
  @ApiProperty() nombre: string;
  @ApiProperty() inicio: string;
  @ApiProperty() fin: string;
  @ApiProperty({ type: [Boolean], description: 'Lunes a sábado: el día cae entre el inicio y el fin de la actividad' }) dias: boolean[];
  @ApiProperty({ description: 'Avance real acumulado (0-100)' }) real: number;
  @ApiProperty({ description: 'Programado al corte' }) programado: number;
  @ApiProperty({ description: 'Programado al lunes siguiente (RN-52)' }) proyectado: number;
  @ApiProperty({ nullable: true, description: 'Lo que el residente hará esa semana (RN-54)' }) actividades_a_realizar: string | null;
}

export class LookAheadObraDto {
  @ApiProperty() id_centro_costo: number;
  @ApiProperty({ nullable: true }) codigo_obra: string | null;
  @ApiProperty() nombre: string;
  @ApiProperty({ nullable: true }) cliente: string | null;
  @ApiProperty({ nullable: true }) tienda: string | null;
  @ApiProperty({ nullable: true }) departamento: string | null;
  @ApiProperty({ nullable: true }) jefe_proyecto: string | null;
  @ApiProperty({ nullable: true }) residente: string | null;
  @ApiProperty() inicio: string;
  @ApiProperty() fin: string;
  @ApiProperty() fin_vigente: string;
  @ApiProperty({ nullable: true }) entrega_real: string | null;
  @ApiProperty() plazo_cliente: number;
  @ApiProperty() plazo_real: number;
  @ApiProperty() dias_para_entrega: number;
  @ApiProperty() real: number;
  @ApiProperty() programado: number;
  @ApiProperty() proyectado: number;
  @ApiProperty({ enum: ['AL_DIA', 'MEDIO', 'ATRASADO'] }) desempeno: string;
  @ApiProperty({ enum: ['PARTIDAS', 'ACTIVIDADES'] }) modo_avance: string;
  @ApiProperty({ type: [LookAheadActividadDto] }) actividades: LookAheadActividadDto[];
}

export class LookAheadDto {
  @ApiProperty() hoy: string;
  @ApiProperty({ description: 'Lunes de la semana vista' }) lunes: string;
  @ApiProperty({ description: 'Lunes siguiente: con él se proyecta lo programado' }) lunes_siguiente: string;
  @ApiProperty({ type: [String], description: 'Lunes a sábado de la semana vista' }) dias: string[];
  @ApiProperty({ type: [LookAheadObraDto] }) obras: LookAheadObraDto[];
  @ApiProperty() al_dia: number;
  @ApiProperty() medio: number;
  @ApiProperty() atrasado: number;
}
