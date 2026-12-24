import { ApiProperty, ApiPropertyOptional, OmitType, PartialType } from '@nestjs/swagger';
import { IsInt, IsNumber, IsOptional, Matches, Max, Min } from 'class-validator';
import { CreateCotizacionDto, CuadroProveedorDto, MEDIOS_PAGO, PORCENTAJE_REGEX } from '../../requerimientos/cotizaciones/cotizacion.dto.js';
import { DECIMAL_REGEX } from '../../requerimientos/requerimiento/requerimiento.dto.js';

// ------------------------------------------------------------------ entrada

/**
 * Cotización de UN paquete de procura: el proveedor da un solo total por todo el paquete (o un % sobre su Meta) y el sistema lo
 * prorratea entre sus ítems en proporción a su costo en el Meta (las líneas por ítem se calculan, no se envían).
 * Cabecera = la de la cotización de un FUR, más las condiciones del contratista (plan 15).
 */
export class CreatePptoCotizacionDto extends OmitType(CreateCotizacionDto, ['lineas'] as const) {
  @ApiProperty({ description: '`ppto_paquete.id`: el paquete que se cotiza (una cotización por proveedor y paquete)' })
  @IsInt()
  @Min(1)
  id_paquete: number;

  @ApiPropertyOptional({
    example: '1000.00',
    description: 'Precio total del paquete tal como lo dio el proveedor (con IGV si `incluye_igv`, sin IGV si no); mayor a 0. No junto con `porcentaje_meta`',
  })
  @IsOptional()
  @Matches(DECIMAL_REGEX, { message: 'total debe ser un decimal no negativo' })
  total?: string;

  @ApiPropertyOptional({
    example: -1.66,
    description: 'En vez del total: porcentaje sobre el Meta de los ítems por cotizar (negativo = por debajo). Solo cotizaciones en soles',
  })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 4 })
  @Min(-99.99)
  @Max(1000)
  porcentaje_meta?: number;

  @ApiPropertyOptional({ example: '10', description: 'Retención de garantía en % (0 a 100). Al registrar, si no se envía, la del tipo de servicio del paquete' })
  @IsOptional()
  @Matches(PORCENTAJE_REGEX, { message: 'garantia_porcentaje debe ser un porcentaje entre 0 y 100' })
  garantia_porcentaje?: string;

  @ApiPropertyOptional({ minimum: 1, maximum: 12, description: 'Cantidad de valorizaciones (sin contar el adelanto). Si no se envía, la del tipo de servicio' })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(12)
  numero_valorizaciones?: number;

  @ApiPropertyOptional({ minimum: 0, maximum: 36, description: 'Meses que se retiene la garantía. Si no se envía, los del tipo de servicio' })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(36)
  meses_garantia?: number;

  @ApiPropertyOptional({ example: '12.50', nullable: true, description: 'Plan 20 (RN-06): tarifa por hora del servicio, sin IGV. Se propone al registrar horas adicionales' })
  @IsOptional()
  @Matches(DECIMAL_REGEX, { message: 'tarifa_hora debe ser un decimal positivo' })
  tarifa_hora?: string | null;
}

/**
 * El paquete no se cambia: se crea otra cotización. Si se cambia `incluye_igv` o `afecto_igv` hay que volver a enviar el total,
 * porque cambia lo que significa; con `total` o `porcentaje_meta` se vuelve a prorratear con los ítems y el Meta de ese momento.
 */
export class UpdatePptoCotizacionDto extends PartialType(OmitType(CreatePptoCotizacionDto, ['id_paquete'] as const)) {}

// ---------------------------------------------------------------- respuesta

export class PptoCotizacionLineaResponseDto {
  @ApiProperty() id: number;
  @ApiProperty() id_ppto_item: number;
  @ApiPropertyOptional() numero_item: string | null;
  @ApiProperty() id_subfase: number;
  @ApiProperty() subfase: string;
  @ApiProperty() codigo: string;
  @ApiProperty() descripcion: string;
  @ApiProperty() unidad: string;
  @ApiProperty() cotiza: boolean;
  @ApiProperty() cantidad: string;
  @ApiProperty({ description: 'Cantidad que hoy pide el ítem en el presupuesto' }) cantidad_item: string;
  @ApiProperty({ description: 'La cantidad cotizada ya no coincide con la del ítem (cambió después de cotizar)' }) cantidad_distinta: boolean;
  @ApiProperty() precio_unitario: string;
  @ApiProperty({ description: 'Precio sin IGV' }) precio_sin_igv: string;
  @ApiProperty({ description: 'Precio con IGV' }) precio_con_igv: string;
  @ApiProperty() subtotal_sin_igv: string;
  @ApiPropertyOptional() plazo_entrega_dias: number | null;
  @ApiPropertyOptional() marca_modelo: string | null;
  @ApiPropertyOptional() observaciones: string | null;
  @ApiProperty({ description: 'Esta línea es la ganadora de su ítem' }) adjudicada: boolean;
}

export class PptoCotizacionResponseDto {
  @ApiProperty() id: number;
  @ApiProperty({ example: 'COT-2026-000001' }) numero: string;
  @ApiProperty() id_presupuesto: number;
  @ApiProperty({ nullable: true, type: Number }) id_paquete: number | null;
  @ApiProperty({ nullable: true, type: String }) paquete: string | null;
  @ApiProperty({ description: 'Es la propuesta pendiente de confirmación' }) es_propuesta: boolean;
  @ApiPropertyOptional({ nullable: true, type: Number, description: 'Solo cotizaciones anteriores a los paquetes' }) id_detalle_fase: number | null;
  @ApiPropertyOptional({ nullable: true, type: String }) fase: string | null;
  @ApiPropertyOptional({ nullable: true, type: Number, description: 'Solo cotizaciones anteriores a los paquetes' }) id_detalle_categoria: number | null;
  @ApiPropertyOptional() subpartida: string | null;
  @ApiPropertyOptional({ description: 'Total del paquete tal como lo dio el proveedor' }) total_global: string | null;
  @ApiProperty({ description: 'Las líneas por ítem salen del prorrateo del total según el costo Meta' }) prorrateada: boolean;
  @ApiProperty() id_proveedor: number;
  @ApiPropertyOptional() proveedor: string | null;
  @ApiProperty() fecha: string;
  @ApiPropertyOptional() referencia: string | null;
  @ApiProperty() moneda_id: string;
  @ApiPropertyOptional() moneda_simbolo: string | null;
  @ApiProperty() incluye_igv: boolean;
  @ApiProperty() afecto_igv: boolean;
  @ApiProperty() forma_pago: string;
  @ApiProperty() dias_credito: number;
  @ApiPropertyOptional() adelanto_porcentaje: string | null;
  @ApiPropertyOptional({ nullable: true, type: String, description: 'Retención de garantía %; `null` = la del tipo de servicio' }) garantia_porcentaje: string | null;
  @ApiPropertyOptional({ nullable: true, type: Number, description: '`null` = la del tipo de servicio' }) numero_valorizaciones: number | null;
  @ApiPropertyOptional({ nullable: true, type: Number, description: '`null` = los del tipo de servicio' }) meses_garantia: number | null;
  @ApiPropertyOptional({ nullable: true, type: String, description: 'Tarifa por hora, sin IGV (RN-06)' }) tarifa_hora: string | null;
  @ApiPropertyOptional({ enum: MEDIOS_PAGO }) medio_pago: string | null;
  @ApiPropertyOptional() plazo_entrega_dias: number | null;
  @ApiPropertyOptional() validez_dias: number | null;
  @ApiPropertyOptional() garantia: string | null;
  @ApiPropertyOptional() condiciones: string | null;
  @ApiPropertyOptional() archivo_url: string | null;
  @ApiPropertyOptional() registrado_por: string | null;
  @ApiProperty() total_sin_igv: string;
  @ApiProperty() igv: string;
  @ApiProperty() total: string;
  @ApiProperty({ description: 'Ítems que gana esta cotización' }) items_adjudicados: number;
  @ApiProperty({ description: 'Sostiene una orden registrada: la cotización es solo de consulta' }) protegida: boolean;
  @ApiProperty({ type: [PptoCotizacionLineaResponseDto] }) lineas: PptoCotizacionLineaResponseDto[];
}

export class CompromisoItemDto {
  @ApiProperty() id_requerimiento: number;
  @ApiProperty() numero_requerimiento: string;
  @ApiProperty() estado_requerimiento: string;
  @ApiPropertyOptional() id_documento: number | null;
  @ApiPropertyOptional() numero_documento: string | null;
  @ApiPropertyOptional() estado_documento: string | null;
}

export class PptoCuadroOfertaDto {
  @ApiProperty() id_cotizacion: number;
  @ApiProperty({ description: '`ppto_cotizacion_detalle.id`' }) id_cot_detalle: number;
  @ApiProperty() cotiza: boolean;
  @ApiProperty() cantidad: string;
  @ApiProperty() precio_sin_igv: string;
  @ApiProperty() precio_con_igv: string;
  @ApiProperty() subtotal_sin_igv: string;
  @ApiPropertyOptional() plazo_entrega_dias: number | null;
  @ApiProperty({ description: 'Cotiza la cantidad completa del ítem: solo así se puede adjudicar' }) cantidad_completa: boolean;
}

export class PptoCuadroLineaDto {
  @ApiProperty() id_ppto_item: number;
  @ApiPropertyOptional() numero_item: string | null;
  @ApiProperty() id_subfase: number;
  @ApiProperty() subfase: string;
  @ApiProperty() codigo: string;
  @ApiProperty() descripcion: string;
  @ApiProperty() unidad: string;
  @ApiProperty({ description: '`PRODUCTO` va en una orden de compra y `SERVICIO` en una orden de servicio' }) tipo_producto: string;
  @ApiProperty() cantidad: string;
  @ApiProperty({ description: 'Costo unitario del Meta' }) costo_unitario_meta: string;
  @ApiProperty({ description: 'Costo total del Meta' }) costo_total_meta: string;
  @ApiPropertyOptional() id_cot_detalle_ganadora: number | null;
  @ApiPropertyOptional() id_cotizacion_ganadora: number | null;
  @ApiPropertyOptional() adjudicado_por: string | null;
  @ApiPropertyOptional() fecha_adjudicacion: string | null;
  @ApiPropertyOptional() comentario_adjudicacion: string | null;
  @ApiProperty({ description: 'La cantidad de la oferta ganadora ya no coincide con la del ítem' }) cantidad_distinta: boolean;
  @ApiProperty({ description: 'El ítem ya tiene una orden registrada: no cambia de proveedor' }) cubierto: boolean;
  @ApiProperty({ description: 'Su cantidad sale de una hoja de metrados (plan 21)' }) tiene_metrado: boolean;
  @ApiPropertyOptional({ type: CompromisoItemDto }) compromiso: CompromisoItemDto | null;
  @ApiProperty({ type: [PptoCuadroOfertaDto] }) ofertas: PptoCuadroOfertaDto[];
}

export class PptoCuadroProveedorDto extends OmitType(CuadroProveedorDto, ['es_ganadora'] as const) {
  @ApiProperty({ description: 'Ítems del paquete que gana este proveedor' }) items_ganados: number;
  @ApiProperty({ description: 'Este proveedor es el ganador del paquete' }) es_ganadora: boolean;
  @ApiProperty({ description: 'Es la propuesta pendiente de confirmación' }) es_propuesta: boolean;
  @ApiPropertyOptional({ description: 'Total del paquete tal como lo dio el proveedor' }) total_global: string | null;
  @ApiPropertyOptional({ nullable: true, type: String }) garantia_porcentaje: string | null;
  @ApiPropertyOptional({ nullable: true, type: Number }) numero_valorizaciones: number | null;
  @ApiPropertyOptional({ nullable: true, type: Number }) meses_garantia: number | null;
  @ApiPropertyOptional({ nullable: true, type: String }) tarifa_hora: string | null;
}

export class PptoCuadroComparativoDto {
  @ApiProperty() id_presupuesto: number;
  @ApiProperty({ example: 'PPTO-2026-001' }) codigo_presupuesto: string;
  @ApiProperty() estado: string;
  @ApiProperty() id_paquete: number;
  @ApiProperty() paquete: string;
  @ApiProperty({ description: 'Meta de los ítems del paquete, sin IGV' }) meta_sin_igv: string;
  @ApiProperty({ description: 'Ítems del paquete' }) items_total: number;
  @ApiProperty({ description: 'Ítems con ganador' }) items_adjudicados: number;
  @ApiPropertyOptional({ description: '`ppto_cotizacion.id` ganadora del paquete' }) id_cotizacion_ganadora: number | null;
  @ApiPropertyOptional({ description: '`ppto_cotizacion.id` propuesta, pendiente de confirmación' }) id_cotizacion_propuesta: number | null;
  @ApiPropertyOptional({ nullable: true, type: String, description: 'Justificación de la propuesta pendiente (con la marca «sobre el Meta»)' }) comentario_propuesta: string | null;
  @ApiProperty({ type: [PptoCuadroLineaDto] }) lineas: PptoCuadroLineaDto[];
  @ApiProperty({ type: [PptoCuadroProveedorDto] }) proveedores: PptoCuadroProveedorDto[];
}

export class PptoSiguienteNumeroDto {
  @ApiProperty({ example: 'COT-2026-000124' }) numero: string;
  @ApiProperty({ description: 'Siempre `true`: el número se asigna al guardar' }) referencial: boolean;
}
