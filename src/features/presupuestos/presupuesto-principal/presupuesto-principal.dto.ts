import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsBoolean, IsInt, IsNumber, IsOptional, IsString, MaxLength, Min } from 'class-validator';
import { PaginationQueryDto } from '../../../platform/db/pagination.dto.js';
import { SinMayusculasCampo } from '../../../platform/http/sin-mayusculas.decorator.js';

export class CreatePresupuestoPrincipalDto {
  @ApiPropertyOptional({ example: 'PPTO-2026-001', description: 'Código único. Si no se envía, se autogenera.' })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  IdPresupuesto?: string;

  @ApiPropertyOptional({ example: 1, description: 'Identificador de empresa' })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(1)
  id_empresa?: number;

  @ApiPropertyOptional({ example: 2026, description: 'ID o aÃ±o del periodo' })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(1)
  periodo?: number;

  @ApiPropertyOptional({ example: 'V1', description: 'VersiÃ³n del presupuesto' })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  Version?: string;

  @ApiPropertyOptional({ example: 'TIENDAS TAMBO S.A.C.', description: 'Código o nombre del anexo/cliente' })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  CodigoAnexo?: string;

  @ApiPropertyOptional({ example: 'OBRA', description: 'Tipo de presupuesto' })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  @SinMayusculasCampo()
  TipoPpto?: string;

  @ApiPropertyOptional({ example: 'CONSTRUCCION EDIFICIO MULTIFAMILIAR', description: 'Nombre del proyecto' })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  Proyecto?: string;

  @ApiPropertyOptional({ example: 'Presupuesto base de obra civil y acabados', description: 'Concepto o alcance' })
  @IsOptional()
  @IsString()
  Concepto?: string;

  @ApiPropertyOptional({ example: '617d63d6', description: 'Centro de costo principal' })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  CodCentroCtoPrincipal?: string;

  @ApiPropertyOptional({ example: 'a47efc23', description: 'CÃ³digo de Centro de Costo asignado' })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  CodCentroCto?: string;

  @ApiPropertyOptional({ example: 42, description: 'ID del Centro de Costo asignado (FK)' })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(1)
  id_centro_costo?: number;

  @ApiPropertyOptional({ example: '2026-01-15', description: 'Fecha de requerimiento' })
  @IsOptional()
  @IsString()
  FechaRequerimiento?: string;

  @ApiPropertyOptional({ example: '2026-06-30', description: 'Fecha de entrega' })
  @IsOptional()
  @IsString()
  FechaEntrega?: string;

  @ApiPropertyOptional({ example: 150000.00, description: 'Costo Directo' })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  CostoDirecto?: number;

  @ApiPropertyOptional({ example: 10, description: 'Porcentaje de Gastos Generales (ej. 10 para 10%)' })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  GGPorcentaje?: number;

  @ApiPropertyOptional({ example: 15000.00, description: 'Gastos Generales calculados' })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  GastosGenerales?: number;

  @ApiPropertyOptional({ example: 10, description: 'Porcentaje de Utilidad' })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  UtiliPorcentaje?: number;

  @ApiPropertyOptional({ example: 15000.00, description: 'Utilidad calculada' })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  Utilidad?: number;

  @ApiPropertyOptional({ example: 5000.00, description: 'ViÃ¡ticos' })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  Viaticos?: number;

  @ApiPropertyOptional({ example: 500.0, description: 'Caja chica proyectada, en soles' })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  CajaChica?: number;

  @ApiPropertyOptional({ default: true, description: 'false = el presupuesto va sin IGV (el total es el subtotal)' })
  @IsOptional()
  @IsBoolean()
  IncluyeIgv?: boolean;

  @ApiPropertyOptional({ example: 0, description: 'Descuento comercial' })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  DsctoComercial?: number;

  @ApiPropertyOptional({
    example: 'EN_REVISION',
    description:
      'Estado editable (PENDIENTE/EN_DESARROLLO, EN_REVISION, OBSERVADO, ANULADO). Aprobar se hace con POST /presupuestos/:id/aprobar.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(50)
  Estado?: string;

  @ApiPropertyOptional({ description: 'Comentarios adicionales' })
  @IsOptional()
  @IsString()
  Comentarios?: string;

  @ApiPropertyOptional({ description: 'Usuario creador' })
  @IsOptional()
  @IsString()
  Usuario?: string;
}

export class UpdatePresupuestoPrincipalDto extends PartialType(CreatePresupuestoPrincipalDto) {}

export class ListPresupuestoPrincipalQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({ description: 'BÃºsqueda por texto (cÃ³digo o proyecto)' })
  @IsOptional()
  @IsString()
  search?: string;

  @ApiPropertyOptional({ description: 'Filtro por Centro de Costo' })
  @IsOptional()
  @IsString()
  CodCentroCto?: string;

  @ApiPropertyOptional({ description: 'Filtro por ID de Centro de Costo (FK)' })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  id_centro_costo?: number;

  @ApiPropertyOptional({ description: 'Filtro por Estado' })
  @IsOptional()
  @IsString()
  Estado?: string;

  @ApiPropertyOptional({ description: 'Filtro por Empresa' })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  id_empresa?: number;

  @ApiPropertyOptional({ description: 'Filtro por Periodo' })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  periodo?: number;
}

export class PresupuestoPrincipalResponseDto {
  @ApiProperty({ example: 1 })
  id: number;

  @ApiProperty({ example: 'PPTO-2026-001' })
  IdPresupuesto: string | null;

  @ApiPropertyOptional({ example: 1 })
  id_empresa: number | null;

  @ApiPropertyOptional({ example: 2026 })
  periodo: number | null;

  @ApiPropertyOptional({ example: 'V1' })
  Version: string | null;

  @ApiPropertyOptional({ example: 'TIENDAS TAMBO S.A.C.' })
  CodigoAnexo: string | null;

  @ApiPropertyOptional({ example: 'TIENDAS TAMBO S.A.C.' })
  Cliente?: string | null;

  @ApiPropertyOptional({ example: 'OBRA' })
  TipoPpto: string | null;

  @ApiPropertyOptional({ example: 'CONSTRUCCION MULTIFAMILIAR' })
  Proyecto: string | null;

  @ApiPropertyOptional({ example: 'Presupuesto de obra civil' })
  Concepto: string | null;

  @ApiPropertyOptional({ example: 'a47efc23' })
  CodCentroCto: string | null;

  @ApiPropertyOptional({ example: 42 })
  id_centro_costo: number | null;

  @ApiPropertyOptional({ example: '2026-01-15' })
  FechaRequerimiento: string | null;

  @ApiPropertyOptional({ example: '2026-06-30' })
  FechaEntrega: string | null;

  @ApiPropertyOptional({ example: '150000.00', description: 'Costo directo del Presupuesto BASE (referencia; la liquidación se calcula sobre el Meta)' })
  CostoDirecto: string | null;

  @ApiPropertyOptional({
    example: '132000.00',
    description: 'Costo directo del Presupuesto META (plan 11): suma del Meta efectivo de sus fases; null = igual al Base. La liquidación (GG, utilidad, IGV y total) se calcula sobre él (plan 14)',
  })
  CostoDirectoMeta: string | null;

  @ApiPropertyOptional({ example: '10.00' })
  GGPorcentaje: string | null;

  @ApiPropertyOptional({ example: '15000.00' })
  GastosGenerales: string | null;

  @ApiPropertyOptional({ example: '10.00' })
  UtiliPorcentaje: string | null;

  @ApiPropertyOptional({ example: '15000.00' })
  Utilidad: string | null;

  @ApiPropertyOptional({ example: '5000.00' })
  Viaticos: string | null;

  @ApiPropertyOptional({ example: '500.00', description: 'Caja chica proyectada' })
  CajaChica: string | null;

  @ApiProperty({ example: true, description: 'false = sin IGV' })
  IncluyeIgv: boolean;

  @ApiPropertyOptional({ example: '0.00' })
  DsctoComercial: string | null;

  @ApiPropertyOptional({ example: '185000.00' })
  SubTotalSinIGV: string | null;

  @ApiPropertyOptional({ example: '33300.00' })
  IGV: string | null;

  @ApiPropertyOptional({ example: '218300.00' })
  Total: string | null;

  @ApiPropertyOptional({ example: 'Aprobado', description: 'Espejo legado de estado_ppto, para las pantallas que aún lo leen' })
  Estado: string | null;

  @ApiPropertyOptional({
    example: 'APROBADO',
    enum: ['EN_DESARROLLO', 'EN_REVISION', 'OBSERVADO', 'APROBADO', 'ENTREGADO', 'LIQUIDADO', 'ANULADO'],
    description: 'Estado normalizado del presupuesto (fuente de verdad)',
  })
  estado_ppto: string;

  @ApiPropertyOptional({ example: 1, description: 'Número de versión (la primera es 1)' })
  numero_version: number;

  @ApiPropertyOptional({ description: 'Presupuesto del que es una nueva versión' })
  id_version_de: number | null;

  @ApiPropertyOptional({ description: 'Quién aprobó el presupuesto' })
  aprobado_por: string | null;

  @ApiPropertyOptional({ description: 'Cuándo se aprobó (ISO 8601)' })
  fecha_aprobacion: string | null;

  @ApiPropertyOptional()
  Comentarios: string | null;

  @ApiPropertyOptional()
  Usuario: string | null;

  @ApiPropertyOptional()
  FechaCreacion: string | null;
}

export class GenerarFursPresupuestoDto {
  @ApiPropertyOptional({ description: 'ID del Anexo trabajador solicitante' })
  @IsOptional()
  @IsInt()
  id_solicitante?: number;

  @ApiPropertyOptional({ description: 'Fecha requerida para los FURs (YYYY-MM-DD)' })
  @IsOptional()
  @IsString()
  fecha_requerida?: string;

  @ApiPropertyOptional({ description: 'Forzar generación incluso si ya existe FUR para la fase' })
  @IsOptional()
  @IsBoolean()
  forzar?: boolean;
}

export class FurGeneradoItemDto {
  @ApiProperty() id_producto: number;
  @ApiProperty() codigo: string;
  @ApiProperty() descripcion: string;
  @ApiProperty() unidad: string;
  @ApiProperty() cantidad: string;
  @ApiProperty() precio_referencial: string;
  @ApiProperty({ description: 'Subfase (categoría del presupuesto) a la que se imputa la línea' }) id_ppto_detalle_categoria: number;
  @ApiProperty({ description: 'Nombre de la subfase' }) subfase: string;
  @ApiPropertyOptional({ description: 'Ítem del presupuesto que originó la línea (el primero si se juntaron varios)' }) id_ppto_item?: number;
}

export class FaseFurPreviewDto {
  @ApiProperty() id_fase: number;
  @ApiProperty() nombre_fase: string;
  @ApiProperty() total_productos: number;
  @ApiProperty() total_cantidad: number;
  @ApiProperty() total_estimado: number;
  @ApiPropertyOptional() fur_existente?: { id: number; numero: string; estado: string } | null;
  @ApiProperty({ description: 'Ítems de la fase que no se piden aquí: ya tienen proveedor ganador o están en un FUR vigente' }) items_ya_pedidos: number;
  @ApiProperty({ type: [FurGeneradoItemDto] }) items: FurGeneradoItemDto[];
}

export class PreviewFursPresupuestoResponseDto {
  @ApiProperty() id_presupuesto: string;
  @ApiProperty() proyecto: string | null;
  @ApiProperty() id_centro_costo: number;
  @ApiProperty() centro_costo: string | null;
  @ApiProperty({ type: [FaseFurPreviewDto] }) fases: FaseFurPreviewDto[];
  @ApiProperty({ description: 'Ítems con cantidad que no se piden aquí porque los pide Procura (paquetes que se cotizan o sin paquete)' })
  items_en_procura: number;
}

export class GenerarFursPresupuestoResponseDto {
  @ApiProperty() id_presupuesto: string;
  @ApiProperty() furs_generados: Array<{
    id: number;
    numero: string;
    id_fase: number;
    nombre_fase: string;
    total_lineas: number;
  }>;
  @ApiProperty() fases_omitidas: Array<{
    id_fase: number;
    nombre_fase: string;
    motivo: string;
  }>;
}


