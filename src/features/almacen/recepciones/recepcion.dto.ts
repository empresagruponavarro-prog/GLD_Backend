import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { ArrayMinSize, IsArray, IsIn, IsInt, IsOptional, IsString, Matches, MaxLength, Min, MinLength, ValidateNested } from 'class-validator';
import { COMPROBANTE_MAX, DECIMAL_REGEX, FECHA_REGEX } from '../documentos/documento.dto.js';

export class RecepcionLineaDto {
  @ApiProperty({ example: 123, description: 'Línea de la OC (ordenCompraDetalle.id) que se recibe' })
  @IsInt()
  @Min(1)
  id_orden_compra_detalle: number;

  @ApiProperty({ example: '4', description: 'Cantidad recibida > 0 y ≤ saldo por recibir' })
  @Matches(DECIMAL_REGEX, { message: 'cantidad debe ser un decimal positivo (hasta 4 decimales)' })
  cantidad: string;
}

export class CreateRecepcionDto {
  @ApiProperty({ example: 240 })
  @IsInt()
  @Min(1)
  id_orden_compra: number;

  @ApiProperty({ example: 1, description: 'Almacén que recibe' })
  @IsInt()
  @Min(1)
  id_almacen: number;

  @ApiProperty({ example: '2026-10-10' })
  @Matches(FECHA_REGEX, { message: 'fecha debe tener formato YYYY-MM-DD' })
  fecha: string;

  @ApiPropertyOptional({ description: 'Anexo tipo Trabajador que recibe' })
  @IsOptional()
  @IsInt()
  @Min(1)
  id_recibido_por?: number;

  @ApiPropertyOptional({
    example: '3.75',
    description: 'Obligatorio si la OC no está en soles: el costo de almacén es precio × tipo de cambio',
  })
  @IsOptional()
  @Matches(DECIMAL_REGEX, { message: 'tipo_cambio debe ser un decimal positivo' })
  tipo_cambio?: string;

  @ApiPropertyOptional({
    example: 'T001-00001234',
    description:
      'Guía de remisión del proveedor, «serie-número» (se separa en el primer guion; hasta 30 caracteres). Obligatoria salvo que Gerencia haya autorizado recibir esa orden sin guía (409 GUIA_REQUERIDA, RN-20 y RN-69)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(COMPROBANTE_MAX)
  guia_remision?: string;

  @ApiPropertyOptional({ example: 'F001-00004567', description: 'N.º de la factura; si aún no llegó, se anota después en el ingreso' })
  @IsOptional()
  @IsString()
  @MaxLength(COMPROBANTE_MAX)
  factura_numero?: string;

  @ApiPropertyOptional({ example: '2026-10-12', description: 'Fecha de la factura (solo con factura_numero)' })
  @IsOptional()
  @Matches(FECHA_REGEX, { message: 'factura_fecha debe tener formato YYYY-MM-DD' })
  factura_fecha?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  observaciones?: string;

  @ApiProperty({ type: [RecepcionLineaDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => RecepcionLineaDto)
  lineas: RecepcionLineaDto[];
}

export class RecepcionPendienteResponseDto {
  @ApiProperty() id: number;
  @ApiPropertyOptional() id_oc: string | null;
  @ApiPropertyOptional() numero_oc: string | null;
  @ApiPropertyOptional() fecha_emision: string | null;
  @ApiPropertyOptional() proveedor: string | null;
  @ApiPropertyOptional() id_centro_costo: number | null;
  @ApiPropertyOptional() centro_costo: string | null;
  @ApiPropertyOptional({ example: 'FUR-000001' }) numero_requerimiento: string | null;
  @ApiPropertyOptional() moneda_simbolo: string | null;
  @ApiPropertyOptional() total: string | null;
  @ApiProperty({ example: 2, description: 'Líneas de producto con saldo por recibir' }) lineas_pendientes: number;
  @ApiProperty({ description: 'Gerencia autorizó recibir esta orden sin guía (RN-69)' }) sin_guia_autorizada: boolean;
}

export class PendientesQueryDto {
  @ApiPropertyOptional({ enum: ['bienes', 'servicios'], description: 'bienes (por defecto): OC con productos por recibir; servicios: OS esperando conformidad (RN-09)' })
  @IsOptional()
  @IsIn(['bienes', 'servicios'])
  clase?: 'bienes' | 'servicios';

  @ApiPropertyOptional({ description: 'Número u código de la orden' })
  @IsOptional()
  @IsString()
  @MaxLength(60)
  search?: string;
}

export class AutorizarSinGuiaDto {
  @ApiProperty({ example: 'El proveedor entrega la guía al cerrar el mes' })
  @IsString()
  @MinLength(3)
  @MaxLength(500)
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  motivo: string;
}

export class AutorizacionSinGuiaDto {
  @ApiProperty() id_documento_origen: number;
  @ApiProperty() motivo: string;
  @ApiProperty() por: string;
  @ApiProperty() en: string;
}

export class RecepcionLineaPendienteResponseDto {
  @ApiProperty() id_detalle: number;
  @ApiProperty() id_producto: number;
  @ApiProperty() codigo: string;
  @ApiProperty() descripcion: string;
  @ApiProperty() unidad: string;
  @ApiProperty({ example: '10' }) cantidad: string;
  @ApiProperty({ example: '4' }) recibida: string;
  @ApiProperty({ example: '6' }) saldo: string;
  @ApiPropertyOptional({ example: '22.5' }) precio: string | null;
}

export class RecepcionNoRecibibleResponseDto {
  @ApiProperty() id_detalle: number;
  @ApiProperty() descripcion: string;
  @ApiProperty({ example: 'Servicio: no ingresa a almacén' }) motivo: string;
}

export class RecepcionOrdenCompraResponseDto {
  @ApiProperty() id: number;
  @ApiPropertyOptional() id_oc: string | null;
  @ApiPropertyOptional() numero_oc: string | null;
  @ApiPropertyOptional() fecha_emision: string | null;
  @ApiPropertyOptional() id_proveedor: number | null;
  @ApiPropertyOptional() proveedor: string | null;
  @ApiPropertyOptional() id_centro_costo: number | null;
  @ApiPropertyOptional() centro_costo: string | null;
  @ApiPropertyOptional() numero_requerimiento: string | null;
  @ApiPropertyOptional() moneda_simbolo: string | null;
  @ApiProperty({ description: 'false → la recepción exige tipo_cambio' }) es_soles: boolean;
  @ApiPropertyOptional() total: string | null;
  @ApiProperty({ description: 'Gerencia autorizó recibir esta orden sin guía (RN-69)' }) sin_guia_autorizada: boolean;
  @ApiPropertyOptional() sin_guia_motivo: string | null;
  @ApiProperty({ type: [RecepcionLineaPendienteResponseDto] }) lineas: RecepcionLineaPendienteResponseDto[];
  @ApiProperty({ type: [RecepcionNoRecibibleResponseDto] }) no_recibibles: RecepcionNoRecibibleResponseDto[];
}
