import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMinSize,
  IsArray,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { PaginationQueryDto } from '../../../platform/db/pagination.dto.js';

export const ESTADOS_REQUERIMIENTO = ['BORRADOR', 'ENVIADO', 'COTIZADO', 'OBSERVADO', 'APROBADO', 'RECHAZADO', 'ANULADO'] as const;
export type EstadoRequerimiento = (typeof ESTADOS_REQUERIMIENTO)[number];

export const ACCIONES_REQUERIMIENTO = ['CREAR', 'ENVIAR', 'CERRAR_COTIZACION', 'REABRIR_COTIZACION', 'OBSERVAR', 'APROBAR', 'RECHAZAR', 'ANULAR'] as const;
export type AccionRequerimiento = (typeof ACCIONES_REQUERIMIENTO)[number];

export const TIPOS_REQUERIMIENTO = [
  'COMPRA',
  'PLANILLA_PERSONAL',
  'PLANILLA_OBRA',
  'CAJA_CHICA',
  'GASTO_FINANCIERO',
  'PAGO_SERVICIO',
  'OTRO',
] as const;
export type TipoRequerimiento = (typeof TIPOS_REQUERIMIENTO)[number];

export const AVANCES_REQUERIMIENTO = ['SIN_ATENDER', 'PARCIAL', 'ATENDIDO'] as const;

export const DECIMAL_REGEX = /^\d{1,12}(\.\d{1,4})?$/;
export const FECHA_REGEX = /^\d{4}-\d{2}-\d{2}$/;

export class RequerimientoLineaDto {
  @ApiProperty({ example: 1, description: 'Producto o servicio del catálogo' })
  @IsInt()
  @Min(1)
  id_producto: number;

  @ApiProperty({ example: '10', description: 'Cantidad > 0 como string decimal (hasta 4 decimales)' })
  @Matches(DECIMAL_REGEX, { message: 'cantidad debe ser un decimal positivo (hasta 4 decimales)' })
  cantidad: string;

  @ApiPropertyOptional({ example: '22.50' })
  @IsOptional()
  @Matches(DECIMAL_REGEX, { message: 'precio_referencial debe ser un decimal no negativo' })
  precio_referencial?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  observaciones?: string;

  @ApiPropertyOptional({ description: 'Anexo beneficiario de la linea (planilla por trabajador); si falta se usa el de la cabecera' })
  @IsOptional()
  @IsInt()
  @Min(1)
  id_beneficiario?: number;

  @ApiPropertyOptional({
    description:
      'Subfase del presupuesto aprobado del centro de costo a la que se imputa la línea (GRP S-09). Opcional; con ella el gasto se ve por subfase',
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  id_ppto_detalle_categoria?: number;
}

export class CreateRequerimientoDto {
  @ApiProperty({ example: '2026-10-10', description: 'Fecha del requerimiento YYYY-MM-DD' })
  @Matches(FECHA_REGEX, { message: 'fecha debe tener formato YYYY-MM-DD' })
  fecha: string;

  @ApiPropertyOptional({ example: '2026-10-20', description: 'Fecha en que se necesita lo solicitado' })
  @IsOptional()
  @Matches(FECHA_REGEX, { message: 'fecha_requerida debe tener formato YYYY-MM-DD' })
  fecha_requerida?: string;

  @ApiProperty({ example: 884, description: 'Centro de costos / proyecto' })
  @IsInt()
  @Min(1)
  id_centro_costo: number;

  @ApiPropertyOptional({ deprecated: true, description: 'Obsoleto (plan 15): se acepta y se ignora; el requerimiento se imputa a un paquete' })
  @IsOptional()
  @IsInt()
  @Min(1)
  id_fase?: number;

  @ApiPropertyOptional({
    nullable: true,
    type: Number,
    description: 'Paquete (`ppto_paquete.id`) de un presupuesto aprobado del centro de costo. Al editar, `null` lo quita',
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  id_ppto_paquete?: number | null;

  @ApiProperty({ description: 'Anexo tipo Trabajador que solicita' })
  @IsInt()
  @Min(1)
  id_solicitante: number;

  @ApiPropertyOptional({ example: 'Sistemas' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  area?: string;

  @ApiPropertyOptional({ enum: TIPOS_REQUERIMIENTO, default: 'COMPRA' })
  @IsOptional()
  @IsIn(TIPOS_REQUERIMIENTO)
  tipo?: TipoRequerimiento;

  @ApiPropertyOptional({ description: 'Anexo beneficiario por defecto (obligatorio en tipos que no son compra si las lineas no lo traen)' })
  @IsOptional()
  @IsInt()
  @Min(1)
  id_beneficiario?: number;

  @ApiPropertyOptional({ description: 'Area de la empresa (maestros/area)' })
  @IsOptional()
  @IsInt()
  @Min(1)
  id_area?: number;

  @ApiProperty({ example: 'Reposición de materiales para la fase de estructura' })
  @IsString()
  @MinLength(1)
  justificacion: string;

  @ApiProperty({ type: [RequerimientoLineaDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => RequerimientoLineaDto)
  lineas: RequerimientoLineaDto[];
}

export class UpdateRequerimientoDto extends PartialType(CreateRequerimientoDto) {}

export const ORIGENES_REQUERIMIENTO = ['MANUAL', 'PPTO_FASE', 'PPTO_ADJUDICACION'] as const;
export type OrigenRequerimiento = (typeof ORIGENES_REQUERIMIENTO)[number];

export class ListRequerimientoQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({ enum: ORIGENES_REQUERIMIENTO })
  @IsOptional()
  @IsIn(ORIGENES_REQUERIMIENTO)
  origen?: OrigenRequerimiento;

  @ApiPropertyOptional({ enum: ESTADOS_REQUERIMIENTO })
  @IsOptional()
  @IsIn(ESTADOS_REQUERIMIENTO)
  estado?: EstadoRequerimiento;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  id_centro_costo?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  id_solicitante?: number;

  @ApiPropertyOptional({ enum: TIPOS_REQUERIMIENTO })
  @IsOptional()
  @IsIn(TIPOS_REQUERIMIENTO)
  tipo?: TipoRequerimiento;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  id_area?: number;

  @ApiPropertyOptional({ description: 'Solo los imputados a ese paquete' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  id_ppto_paquete?: number;

  @ApiPropertyOptional({ example: '2026-10-01' })
  @IsOptional()
  @Matches(FECHA_REGEX)
  desde?: string;

  @ApiPropertyOptional({ example: '2026-10-31' })
  @IsOptional()
  @Matches(FECHA_REGEX)
  hasta?: string;

  @ApiPropertyOptional({ description: 'Búsqueda parcial por número o justificación' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;
}

export class RequerimientoLineaResponseDto {
  @ApiProperty() id: number;
  @ApiProperty() id_producto: number;
  @ApiProperty() codigo: string;
  @ApiProperty() descripcion: string;
  @ApiProperty({ enum: ['PRODUCTO', 'SERVICIO'] }) tipo_producto: string;
  @ApiProperty() unidad: string;
  @ApiProperty({ example: '10' }) cantidad: string;
  @ApiPropertyOptional({ example: '8', description: 'Se fija al aprobar' }) cantidad_aprobada: string | null;
  @ApiPropertyOptional() precio_referencial: string | null;
  @ApiPropertyOptional() observaciones: string | null;
  @ApiPropertyOptional() id_beneficiario: number | null;
  @ApiPropertyOptional() beneficiario: string | null;
  @ApiPropertyOptional({ description: 'Subfase del presupuesto a la que se imputa la línea' }) id_ppto_detalle_categoria: number | null;
  @ApiPropertyOptional({ description: 'Nombre de la subfase' }) subfase: string | null;
  @ApiProperty({ example: '3', description: 'Suma de lo ordenado en OC' }) cantidad_ordenada: string;
  @ApiProperty({ example: '5', description: 'aprobada - ordenada (0 si no está aprobado)' }) saldo_por_ordenar: string;
}

export class RequerimientoEventoResponseDto {
  @ApiProperty() id: number;
  @ApiProperty({ enum: ACCIONES_REQUERIMIENTO }) accion: string;
  @ApiPropertyOptional({ enum: ESTADOS_REQUERIMIENTO }) estado_anterior: string | null;
  @ApiProperty({ enum: ESTADOS_REQUERIMIENTO }) estado_nuevo: string;
  @ApiPropertyOptional() id_anexo: number | null;
  @ApiPropertyOptional() anexo: string | null;
  @ApiPropertyOptional() comentario: string | null;
  @ApiProperty() created_at: string;
}

export class RequerimientoOrdenCompraResponseDto {
  @ApiProperty() id: number;
  @ApiPropertyOptional() id_oc: string | null;
  @ApiPropertyOptional() numero_oc: string | null;
  @ApiPropertyOptional() total: string | null;
  @ApiPropertyOptional() fecha_emision: string | null;
  @ApiPropertyOptional() numero_documento: string | null;
  @ApiPropertyOptional() clase_documento: string | null;
  @ApiPropertyOptional() estado: string | null;
}

export class RequerimientoResponseDto {
  @ApiProperty() id: number;
  @ApiProperty({ example: 'FUR-000001' }) numero: string;
  @ApiProperty({ example: '2026-10-10' }) fecha: string;
  @ApiPropertyOptional() fecha_requerida: string | null;
  @ApiProperty() id_centro_costo: number;
  @ApiPropertyOptional() centro_costo: string | null;
  @ApiPropertyOptional({ description: 'Solo en requerimientos anteriores o generados por fase desde el presupuesto' }) id_fase: number | null;
  @ApiPropertyOptional() fase: string | null;
  @ApiPropertyOptional({ nullable: true, type: Number }) id_ppto_paquete: number | null;
  @ApiPropertyOptional({ nullable: true, type: String, example: 'PQ-01' }) paquete_codigo: string | null;
  @ApiPropertyOptional({ nullable: true, type: String, description: 'Nombre del paquete' }) paquete: string | null;
  @ApiProperty() id_solicitante: number;
  @ApiPropertyOptional() solicitante: string | null;
  @ApiPropertyOptional() area: string | null;
  @ApiProperty({ enum: TIPOS_REQUERIMIENTO }) tipo: string;
  @ApiPropertyOptional() id_beneficiario: number | null;
  @ApiPropertyOptional() beneficiario: string | null;
  @ApiPropertyOptional() id_area: number | null;
  @ApiPropertyOptional({ description: 'Nombre del area de la empresa' }) area_nombre: string | null;
  @ApiPropertyOptional() id_cotizacion_ganadora: number | null;
  @ApiPropertyOptional() comentario_adjudicacion: string | null;
  @ApiProperty({ enum: ORIGENES_REQUERIMIENTO, description: 'MANUAL, PPTO_FASE (borrador de «Generar FURs») o PPTO_ADJUDICACION (generado al adjudicar cotizaciones)' }) origen: string;
  @ApiPropertyOptional({ description: 'Presupuesto (`ppto_Principal.id`) del que nació' }) id_ppto_principal: number | null;
  @ApiPropertyOptional({ example: 'PPTO-2026-001' }) codigo_presupuesto: string | null;
  @ApiProperty({ description: 'Alguna de sus órdenes es provisional: lo gestiona el presupuesto hasta que se apruebe' }) provisional: boolean;
  @ApiProperty({ example: 2 }) total_cotizaciones: number;
  @ApiProperty() justificacion: string;
  @ApiProperty({ enum: ESTADOS_REQUERIMIENTO }) estado: string;
  @ApiPropertyOptional() id_aprobador: number | null;
  @ApiPropertyOptional() aprobador: string | null;
  @ApiPropertyOptional() fecha_aprobacion: string | null;
  @ApiPropertyOptional() comentario_aprobacion: string | null;
  @ApiPropertyOptional({ enum: AVANCES_REQUERIMIENTO, description: 'Solo con el FUR APROBADO' }) avance: string | null;
  @ApiProperty() created_at: string;
  @ApiProperty({ example: 3 }) total_lineas: number;
  @ApiPropertyOptional({ type: [RequerimientoLineaResponseDto] }) lineas?: RequerimientoLineaResponseDto[];
  @ApiPropertyOptional({ type: [RequerimientoEventoResponseDto] }) eventos?: RequerimientoEventoResponseDto[];
  @ApiPropertyOptional({ type: [RequerimientoOrdenCompraResponseDto] }) ordenes_compra?: RequerimientoOrdenCompraResponseDto[];
}
