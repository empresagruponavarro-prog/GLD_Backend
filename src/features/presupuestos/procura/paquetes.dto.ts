import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayNotEmpty, IsArray, IsBoolean, IsIn, IsInt, IsNotEmpty, IsOptional, IsString, MaxLength, Min, ValidateIf } from 'class-validator';
import { ESTADOS_PAQUETE, type EstadoPaquete } from './shared/estado-paquete.js';
import { LARGO_NOMBRE, MODALIDADES, type Modalidad } from './shared/paquetes.js';
import { ETAPAS_PAQUETE, type EtapaPaquete } from './shared/resumen-paquetes.js';

/** Tope de ítems por petición: muy por encima de un presupuesto real (≈ 500). */
const MAX_ITEMS = 5000;
/** Tope de paquetes que se unen de una vez. */
const MAX_UNION = 200;

// ------------------------------------------------------------------ entrada

export class CreatePaqueteDto {
  @ApiPropertyOptional({ example: 'CARPINTERIA METALICA 2', description: 'Obligatorio salvo con `id_detalle_categoria` (toma el de la subpartida)' })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(LARGO_NOMBRE)
  nombre?: string;

  @ApiPropertyOptional({ type: [Number], description: '`ppto_DetalleItems.id` que pasan al paquete nuevo (partir). No junto con `id_detalle_categoria`' })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_ITEMS)
  @IsInt({ each: true })
  ids_item?: number[];

  @ApiPropertyOptional({ description: '`ppto_DetalleFasesCate.id`: arma el paquete con todos los ítems de esa subpartida' })
  @IsOptional()
  @IsInt()
  @Min(1)
  id_detalle_categoria?: number;

  @ApiPropertyOptional({ description: 'Categoría para las condiciones sugeridas; sin valor, la del ítem de mayor monto' })
  @IsOptional()
  @IsInt()
  @Min(1)
  id_categoria?: number;

  @ApiPropertyOptional({ enum: MODALIDADES, default: 'COTIZA' })
  @IsOptional()
  @IsIn(MODALIDADES)
  modalidad?: Modalidad;

  @ApiPropertyOptional({ description: 'Área responsable; solo con `modalidad = OTRA_AREA`' })
  @IsOptional()
  @IsInt()
  @Min(1)
  id_area?: number;

  @ApiPropertyOptional({ example: 'Incluye tanque elevado' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  observacion?: string;
}

export class UpdatePaqueteDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(LARGO_NOMBRE)
  nombre?: string;

  @ApiPropertyOptional({ enum: MODALIDADES })
  @IsOptional()
  @IsIn(MODALIDADES)
  modalidad?: Modalidad;

  @ApiPropertyOptional({ nullable: true, type: Number })
  @ValidateIf((_o, v) => v !== undefined && v !== null)
  @IsInt()
  @Min(1)
  id_area?: number | null;

  @ApiPropertyOptional({ nullable: true, type: String, description: 'Vacío o null la quita' })
  @ValidateIf((_o, v) => v !== undefined && v !== null)
  @IsString()
  @MaxLength(500)
  observacion?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(0)
  orden?: number;

  @ApiPropertyOptional({ nullable: true, type: Number })
  @ValidateIf((_o, v) => v !== undefined && v !== null)
  @IsInt()
  @Min(1)
  id_categoria?: number | null;

  @ApiPropertyOptional({ description: 'Pago simple: una valorización, sin garantía. Solo se cambia sin cotizaciones' })
  @ValidateIf((_o, v) => v !== undefined)
  @IsBoolean()
  pago_simple?: boolean;
}

export class AsignarItemsDto {
  @ApiProperty({ nullable: true, type: Number, description: 'Paquete de destino; `null` = «Sin paquete»' })
  @ValidateIf((_o, v) => v !== null)
  @IsInt()
  @Min(1)
  id_paquete: number | null;

  @ApiProperty({ type: [Number] })
  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(MAX_ITEMS)
  @IsInt({ each: true })
  ids_item: number[];
}

export class UnirPaqueteDto {
  @ApiProperty({ description: 'Paquete que se conserva y recibe los ítems; el de la ruta se elimina' })
  @IsInt()
  @Min(1)
  id_paquete_destino: number;

  @ApiPropertyOptional({ type: [Number], description: 'Otros paquetes que se unen además del de la ruta, en el orden en que se eligieron' })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_UNION)
  @IsInt({ each: true })
  @Min(1, { each: true })
  ids_origen?: number[];

  @ApiPropertyOptional({ description: 'Tipo de servicio que queda: la categoría de alguno de los paquetes unidos. Sin valor, la del destino' })
  @IsOptional()
  @IsInt()
  @Min(1)
  id_categoria?: number;
}

export class FiltroItemsDto {
  @ApiPropertyOptional({ description: 'Texto en el código, la descripción, la categoría o la subpartida' })
  @IsOptional()
  @IsString()
  q?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  id_fase?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  id_subfase?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  id_categoria?: number;

  @ApiPropertyOptional({ description: '0 = solo los que están «Sin paquete»' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  id_paquete?: number;
}

/** Estados que lista la bandeja de Procura: todos menos los anulados. */
export const ESTADOS_BANDEJA = ['EN_DESARROLLO', 'EN_REVISION', 'OBSERVADO', 'APROBADO', 'ENTREGADO', 'LIQUIDADO'] as const;
export type EstadoBandeja = (typeof ESTADOS_BANDEJA)[number];

export class FiltroBandejaDto {
  @ApiPropertyOptional({ enum: ESTADOS_PAQUETE, description: 'Solo presupuestos con algún paquete en ese estado (`POR_CONFIRMAR` = bandeja del jefe)' })
  @IsOptional()
  @IsIn(ESTADOS_PAQUETE)
  estado?: EstadoPaquete;

  @ApiPropertyOptional({ enum: ESTADOS_BANDEJA, description: 'Solo presupuestos en ese estado; sin valor, todos los no anulados' })
  @IsOptional()
  @IsIn(ESTADOS_BANDEJA)
  estado_ppto?: EstadoBandeja;
}

// ------------------------------------------------------------------ salida

export class MontosPaqueteDto {
  @ApiProperty({ description: 'Ítems con cantidad' }) items: number;
  @ApiProperty() meta_sin_igv: number;
  @ApiProperty() meta_con_igv: number;
}

export class CotizacionResumenDto {
  @ApiProperty() id: number;
  @ApiProperty() id_proveedor: number;
  @ApiProperty({ nullable: true, type: String }) proveedor: string | null;
  @ApiProperty({ description: 'Ya no corresponde a los ítems del paquete' }) desactualizada: boolean;
}

export class FirmaDto {
  @ApiProperty() por: string;
  @ApiProperty({ nullable: true, type: String }) en: string | null;
}

export class PropuestaDto extends FirmaDto {
  @ApiProperty({ nullable: true, type: String }) comentario: string | null;
}

export class OrdenInternaDto extends FirmaDto {
  @ApiProperty({ description: 'Monto propuesto, sin IGV y en soles' }) monto: number;
}

export class ObservacionJefeDto extends FirmaDto {
  @ApiProperty({ nullable: true, type: String }) motivo: string | null;
}

export class ProgresoEnviosDto {
  @ApiProperty({ description: 'Envíos de la empresa que se esperan (3 por defecto)' }) total: number;
  @ApiProperty({ description: 'Despachados o cerrados' }) atendidos: number;
}

export class PaqueteResumenDto extends MontosPaqueteDto {
  @ApiProperty() id: number;
  @ApiProperty({ example: 'PQ-01' }) codigo: string;
  @ApiProperty() nombre: string;
  @ApiProperty({ enum: MODALIDADES }) modalidad: Modalidad;
  @ApiProperty({ nullable: true, type: String }) observacion: string | null;
  @ApiProperty({ nullable: true, type: Number }) id_categoria: number | null;
  @ApiProperty({ nullable: true, type: String, description: 'Tipo de servicio (descripción de la categoría)' }) categoria: string | null;
  @ApiProperty({ nullable: true, type: Number }) id_area: number | null;
  @ApiProperty({ nullable: true, type: String }) area: string | null;
  @ApiProperty({ enum: ESTADOS_PAQUETE }) estado: EstadoPaquete;
  @ApiProperty({ enum: ETAPAS_PAQUETE, description: 'Etapa del tablero de avance' }) etapa: EtapaPaquete;
  @ApiProperty({ nullable: true, type: ProgresoEnviosDto, description: 'Plan 20: avance de los envíos de un paquete «Por envíos» («En envíos (1 de 3)»)' }) envios: ProgresoEnviosDto | null;
  @ApiProperty({ description: 'Pago simple: una valorización, sin retención ni meses de garantía' }) pago_simple: boolean;
  @ApiProperty({ description: 'Número de cotizaciones' }) cotizaciones: number;
  @ApiProperty({ type: [CotizacionResumenDto] }) ofertas: CotizacionResumenDto[];
  @ApiProperty({ nullable: true, type: Number }) id_propuesta: number | null;
  @ApiProperty({ nullable: true, type: PropuestaDto }) propuesta: PropuestaDto | null;
  @ApiProperty({ nullable: true, type: OrdenInternaDto, description: 'Plan 18: orden interna propuesta (personal propio), pendiente del jefe de procura' }) orden_interna: OrdenInternaDto | null;
  @ApiProperty({ nullable: true, type: ObservacionJefeDto }) observacion_jefe: ObservacionJefeDto | null;
  @ApiProperty({ nullable: true, type: FirmaDto }) confirmacion: FirmaDto | null;
  @ApiProperty({ type: [String], description: 'Proveedores ganadores de sus ítems' }) proveedores: string[];
  @ApiProperty({ nullable: true, type: Number, description: 'Sin IGV, en soles; null si ningún ítem tiene ganador' }) adjudicado: number | null;
  @ApiProperty({ nullable: true, type: Number, description: 'Adjudicado − Meta' }) diferencia: number | null;
  @ApiProperty() items_adjudicados: number;
}

export class TotalesProcuraDto extends MontosPaqueteDto {
  @ApiProperty({ description: 'Lo adjudicado y, en lo no adjudicado, su Meta' }) adjudicado: number;
  @ApiProperty() diferencia: number;
}

export class ConciliacionProcuraDto {
  @ApiProperty() meta_presupuesto: number;
  @ApiProperty() en_paquetes: number;
  @ApiProperty() sin_paquete: number;
  @ApiProperty({ description: 'Montos Meta escritos a mano en subpartidas sin ítems' }) sin_items: number;
}

export class TramoAvanceDto {
  @ApiProperty() paquetes: number;
  @ApiProperty() meta_sin_igv: number;
  @ApiProperty() meta_con_igv: number;
}

export class AvanceProcuraDto {
  @ApiProperty({ type: TramoAvanceDto, description: 'Todo lo que se cotiza = sin cotizar + en cotización + adjudicado' }) cotiza: TramoAvanceDto;
  @ApiProperty({ type: TramoAvanceDto }) sin_cotizar: TramoAvanceDto;
  @ApiProperty({ type: TramoAvanceDto }) en_cotizacion: TramoAvanceDto;
  @ApiProperty({ type: TramoAvanceDto, description: 'Meta de lo que ya tiene orden' }) adjudicado: TramoAvanceDto;
  @ApiProperty() porcentaje_monto: number;
  @ApiProperty() porcentaje_paquetes: number;
  @ApiProperty({ type: TramoAvanceDto, description: 'Personal propio u otra área: no cuentan en el avance' }) no_cotiza: TramoAvanceDto;
}

export class ResumenProcuraDto {
  @ApiProperty() id: number;
  @ApiProperty() id_presupuesto: string;
  @ApiProperty({ example: 'APROBADO' }) estado_ppto: string;
  @ApiProperty({ description: 'false = el presupuesto no está aprobado: solo lectura' }) editable: boolean;
  @ApiProperty({ type: [PaqueteResumenDto] }) paquetes: PaqueteResumenDto[];
  @ApiProperty({ type: MontosPaqueteDto }) sin_paquete: MontosPaqueteDto;
  @ApiProperty({ type: TotalesProcuraDto }) totales: TotalesProcuraDto;
  @ApiProperty({ type: AvanceProcuraDto }) avance: AvanceProcuraDto;
  @ApiProperty({ type: ConciliacionProcuraDto }) conciliacion: ConciliacionProcuraDto;
}

export class GenerarPaquetesResponseDto extends ResumenProcuraDto {
  @ApiProperty() creados: number;
  @ApiProperty() items_asignados: number;
}

export class PaqueteCreadoResponseDto extends ResumenProcuraDto {
  @ApiProperty() id_paquete: number;
}

export class PaquetesUnidosResponseDto extends ResumenProcuraDto {
  @ApiProperty({ description: 'El nombre compuesto pasaba de 120 caracteres y se recortó' }) nombre_recortado: boolean;
}

export class ItemProcuraDto {
  @ApiProperty({ description: '`ppto_DetalleItems.id`' }) id: number;
  @ApiProperty({ nullable: true, type: Number }) id_paquete: number | null;
  @ApiProperty({ nullable: true, type: Number }) id_fase: number | null;
  @ApiProperty() fase: string;
  @ApiProperty() id_subfase: number;
  @ApiProperty() subfase: string;
  @ApiProperty({ nullable: true, type: String }) numero: string | null;
  @ApiProperty() codigo: string;
  @ApiProperty() descripcion: string;
  @ApiProperty() unidad: string;
  @ApiProperty({ description: 'Tiene hoja de metrados (plan 21): se consulta en `presupuestos/categorias-asignadas/:idSubfase/items/:id/metrado`' }) tiene_metrado: boolean;
  @ApiProperty() id_categoria: number;
  @ApiProperty() categoria: string;
  @ApiProperty() cantidad: number;
  @ApiProperty({ description: 'Precio unitario Meta, sin IGV' }) pu_meta: number;
  @ApiProperty() total_meta: number;
  @ApiProperty({ nullable: true, type: Number, description: 'Importe con el proveedor ganador, en soles y sin IGV; null sin ganador o sin tipo de cambio' }) adjudicado: number | null;
  @ApiProperty({ description: 'Con orden registrada: no cambia de paquete' }) cubierto: boolean;
  @ApiProperty({ nullable: true, type: String }) proveedor: string | null;
}

export class HojaPaqueteDto extends MontosPaqueteDto {
  @ApiProperty() id: number;
  @ApiProperty() codigo: string;
  @ApiProperty() nombre: string;
  @ApiProperty({ enum: MODALIDADES }) modalidad: Modalidad;
  @ApiProperty({ nullable: true, type: String }) observacion: string | null;
  @ApiProperty({ type: [ItemProcuraDto], description: 'Solo ítems con cantidad' }) detalle: ItemProcuraDto[];
}

export class HojasProcuraDto {
  @ApiProperty() id: number;
  @ApiProperty() id_presupuesto: string;
  @ApiProperty({ nullable: true, type: String }) proyecto: string | null;
  @ApiProperty({ nullable: true, type: String }) centro_costo: string | null;
  @ApiProperty({ type: [HojaPaqueteDto] }) paquetes: HojaPaqueteDto[];
  @ApiProperty({ type: [ItemProcuraDto] }) sin_paquete: ItemProcuraDto[];
  @ApiProperty({ type: TotalesProcuraDto }) totales: TotalesProcuraDto;
}

export class BandejaProcuraDto {
  @ApiProperty() id: number;
  @ApiProperty() id_presupuesto: string;
  @ApiProperty({ nullable: true, type: String }) proyecto: string | null;
  @ApiProperty({ nullable: true, type: Number }) id_centro_costo: number | null;
  @ApiProperty({ nullable: true, type: String }) centro_costo: string | null;
  @ApiProperty({ enum: ESTADOS_BANDEJA }) estado_ppto: EstadoBandeja;
  @ApiProperty({ description: 'Ya se aprobó el Meta: se puede entrar a sus paquetes' }) abierto: boolean;
  @ApiProperty() meta_sin_igv: number;
  @ApiProperty({ nullable: true, type: Number, description: 'null mientras el Meta no esté aprobado' }) adjudicado: number | null;
  @ApiProperty() paquetes: number;
  @ApiProperty({ description: 'Paquetes por estado', example: { SIN_COTIZAR: 12, POR_CONFIRMAR: 2 } }) por_estado: Record<string, number>;
  @ApiProperty({ description: 'Ítems con cantidad sin paquete' }) items_sin_paquete: number;
}
