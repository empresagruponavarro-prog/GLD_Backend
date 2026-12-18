import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { IsBoolean, IsIn, IsInt, IsOptional, IsString, Matches, Max, MaxLength, Min, MinLength, ValidateIf } from 'class-validator';
import { SinMayusculasCampo } from '../../../platform/http/sin-mayusculas.decorator.js';
import { ESTADOS_DOCUMENTO, REGLAS_PLAZO, type EstadoDocumento, type ReglaPlazo } from './plazos.js';

const recortar = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
const FECHA = /^\d{4}-\d{2}-\d{2}$/;

export class ConteoDocumentosDto {
  @ApiProperty() total: number;
  @ApiProperty() pendientes: number;
  @ApiProperty() enviados: number;
  @ApiProperty() observados: number;
  @ApiProperty() aprobados: number;
  @ApiProperty() no_aplica: number;
  @ApiProperty({ description: 'Pendientes cuya fecha límite ya pasó' }) vencidos: number;
}

export class FechasObraDto {
  @ApiPropertyOptional({ nullable: true, type: String }) inicio: string | null;
  @ApiPropertyOptional({ nullable: true, type: String }) pre_entrega: string | null;
  @ApiPropertyOptional({ nullable: true, type: String, description: 'Fin vigente de la obra' }) entrega: string | null;
}

export class PersonaDocumentoDto {
  @ApiProperty() id: number;
  @ApiProperty() nombre: string;
}

export class DocumentoObraDto {
  @ApiProperty() id: number;
  @ApiProperty({ example: 'DOSSIER_DIGITAL' }) codigo: string;
  @ApiProperty() nombre: string;
  @ApiPropertyOptional({ nullable: true, type: String }) descripcion: string | null;
  @ApiProperty({ enum: REGLAS_PLAZO }) regla: ReglaPlazo;
  @ApiPropertyOptional({ nullable: true, type: Number }) dias: number | null;
  @ApiProperty({ enum: ESTADOS_DOCUMENTO }) estado: EstadoDocumento;
  @ApiPropertyOptional({ nullable: true, type: String }) motivo_no_aplica: string | null;
  @ApiPropertyOptional({ nullable: true, type: String, description: 'La que da la regla con los días de la obra, o la escrita a mano' }) fecha_limite: string | null;
  @ApiPropertyOptional({ nullable: true, type: String, description: 'La escrita a mano para esta obra' }) fecha_limite_manual: string | null;
  @ApiProperty({ description: 'Pendiente y pasada su fecha límite' }) vencido: boolean;
  @ApiPropertyOptional({ type: PersonaDocumentoDto, nullable: true, description: 'El responsable escrito o, si no hay, la Oficina Técnica de la obra' }) responsable: PersonaDocumentoDto | null;
  @ApiProperty({ description: 'false = es el de la Oficina Técnica, no uno asignado al documento' }) responsable_propio: boolean;
  @ApiPropertyOptional({ nullable: true, type: String }) enlace: string | null;
  @ApiPropertyOptional({ nullable: true, type: String }) fecha_estado: string | null;
  @ApiPropertyOptional({ nullable: true, type: String }) actualizado_por: string | null;
}

export class ControlDocumentosObraDto {
  @ApiProperty() id_centro_costo: number;
  @ApiProperty() centro_costo: string;
  @ApiProperty({ description: 'La obra ya copió la lista de su cliente' }) activo: boolean;
  @ApiPropertyOptional({ nullable: true, type: Number }) id_cliente: number | null;
  @ApiPropertyOptional({ nullable: true, type: String }) cliente: string | null;
  @ApiProperty({ description: 'El cliente de la obra tiene documentos exigidos' }) cliente_con_lista: boolean;
  @ApiProperty({ description: 'Documentos de la lista del cliente que la obra todavía no tiene (se agregan con «activar»)' }) documentos_por_agregar: number;
  @ApiProperty({ type: FechasObraDto }) fechas: FechasObraDto;
  @ApiPropertyOptional({ type: PersonaDocumentoDto, nullable: true }) oficina_tecnica: PersonaDocumentoDto | null;
  @ApiProperty({ description: 'Todos los documentos están Enviados, Aprobados o No aplican (RN-65)' }) completa: boolean;
  @ApiProperty({ type: ConteoDocumentosDto }) conteo: ConteoDocumentosDto;
  @ApiProperty({ type: [DocumentoObraDto] }) documentos: DocumentoObraDto[];
}

export class CeldaDocumentoDto {
  @ApiProperty() codigo: string;
  @ApiProperty() nombre: string;
  @ApiProperty({ enum: ESTADOS_DOCUMENTO }) estado: EstadoDocumento;
  @ApiPropertyOptional({ nullable: true, type: String }) fecha_limite: string | null;
  @ApiProperty() vencido: boolean;
}

export class FilaDocumentosDto {
  @ApiProperty() id_centro_costo: number;
  @ApiPropertyOptional({ nullable: true, type: String }) codigo_obra: string | null;
  @ApiPropertyOptional({ nullable: true, type: String }) centro_costo: string | null;
  @ApiPropertyOptional({ nullable: true, type: String }) cliente: string | null;
  @ApiPropertyOptional({ nullable: true, type: String }) estado_obra: string | null;
  @ApiProperty() activo: boolean;
  @ApiProperty() completa: boolean;
  @ApiPropertyOptional({ type: PersonaDocumentoDto, nullable: true }) oficina_tecnica: PersonaDocumentoDto | null;
  @ApiProperty({ type: ConteoDocumentosDto }) conteo: ConteoDocumentosDto;
  @ApiProperty({ type: [CeldaDocumentoDto] }) documentos: CeldaDocumentoDto[];
}

export class ColumnaDocumentoDto {
  @ApiProperty() codigo: string;
  @ApiProperty() nombre: string;
}

export class TableroDocumentosDto {
  @ApiProperty() hoy: string;
  @ApiProperty({ type: [ColumnaDocumentoDto], description: 'Los documentos que aparecen en alguna obra' }) columnas: ColumnaDocumentoDto[];
  @ApiProperty({ type: [FilaDocumentosDto] }) obras: FilaDocumentosDto[];
}

export class EventoDocumentoDto {
  @ApiProperty() id: number;
  @ApiPropertyOptional({ enum: ESTADOS_DOCUMENTO, nullable: true }) estado_anterior: EstadoDocumento | null;
  @ApiProperty({ enum: ESTADOS_DOCUMENTO }) estado_nuevo: EstadoDocumento;
  @ApiPropertyOptional({ nullable: true, type: String }) comentario: string | null;
  @ApiProperty() usuario: string;
  @ApiProperty() fecha: string;
}

export class ActualizarDocumentoObraDto {
  @ApiPropertyOptional({ enum: ESTADOS_DOCUMENTO })
  @IsOptional()
  @IsIn(ESTADOS_DOCUMENTO)
  estado?: EstadoDocumento;

  @ApiPropertyOptional({ description: 'Queda en el historial con el cambio de estado (RN-63)' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  @Transform(recortar)
  comentario?: string;

  @ApiPropertyOptional({ description: 'Obligatorio al pasar a «No aplica»' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  @Transform(recortar)
  motivo_no_aplica?: string;

  @ApiPropertyOptional({ nullable: true, example: '2026-06-01', description: 'Cambia el plazo solo en esta obra; null vuelve a la regla' })
  @IsOptional()
  @ValidateIf((_o, v) => v !== null)
  @Matches(FECHA, { message: 'fecha_limite_manual debe ser YYYY-MM-DD' })
  fecha_limite_manual?: string | null;

  @ApiPropertyOptional({ nullable: true, type: Number, description: 'Responsable del documento; null vuelve a la Oficina Técnica de la obra' })
  @IsOptional()
  @ValidateIf((_o, v) => v !== null)
  @Type(() => Number)
  @IsInt()
  @Min(1)
  id_responsable?: number | null;

  @ApiPropertyOptional({ nullable: true, description: 'Enlace a la carpeta o al archivo (RN-64); null lo quita' })
  @IsOptional()
  @ValidateIf((_o, v) => v !== null)
  @IsString()
  @MaxLength(500)
  @Matches(/^https?:\/\/\S+$/i, { message: 'enlace debe empezar con http:// o https://' })
  @SinMayusculasCampo()
  enlace?: string | null;
}

export class GuardarOficinaTecnicaDto {
  @ApiProperty({ nullable: true, type: Number, description: 'Anexo (trabajador) de Oficina Técnica de la obra; null lo quita' })
  @ValidateIf((_o, v) => v !== null)
  @Type(() => Number)
  @IsInt()
  @Min(1)
  id_resp_oficina_tecnica: number | null;
}

export class ExigidoDto {
  @ApiProperty() id: number;
  @ApiProperty() id_cliente: number;
  @ApiProperty() codigo: string;
  @ApiProperty() nombre: string;
  @ApiPropertyOptional({ nullable: true, type: String }) descripcion: string | null;
  @ApiProperty({ enum: REGLAS_PLAZO }) regla: ReglaPlazo;
  @ApiPropertyOptional({ nullable: true, type: Number }) dias: number | null;
  @ApiProperty() orden: number;
  @ApiProperty() activo: boolean;
}

export class ListaClienteDto {
  @ApiProperty() id_cliente: number;
  @ApiProperty() cliente: string;
  @ApiProperty({ type: [ExigidoDto] }) documentos: ExigidoDto[];
}

export class CrearExigidoDto {
  @ApiProperty({ description: 'Anexo del cliente' })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  id_cliente: number;

  @ApiProperty({ example: 'Dossier digital' })
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  @Transform(recortar)
  nombre: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(200)
  @Transform(recortar)
  descripcion?: string;

  @ApiProperty({ enum: REGLAS_PLAZO })
  @IsIn(REGLAS_PLAZO)
  regla: ReglaPlazo;

  @ApiPropertyOptional({ description: 'Días de calendario; obligatorio con DIAS_DESDE_INICIO y DIAS_DESPUES_ENTREGA' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(365)
  dias?: number;
}

export class ActualizarExigidoDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  @Transform(recortar)
  nombre?: string;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @ValidateIf((_o, v) => v !== null)
  @IsString()
  @MaxLength(200)
  @Transform(recortar)
  descripcion?: string | null;

  @ApiPropertyOptional({ enum: REGLAS_PLAZO })
  @IsOptional()
  @IsIn(REGLAS_PLAZO)
  regla?: ReglaPlazo;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(365)
  dias?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  orden?: number;

  @ApiPropertyOptional({ description: 'Desactivarlo lo saca de las obras que lo copien desde ahora; las que ya lo tienen lo conservan' })
  @IsOptional()
  @IsBoolean()
  activo?: boolean;
}

export class CopiarListaDto {
  @ApiProperty({ description: 'Cliente cuya lista se copia' })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  id_cliente_origen: number;

  @ApiProperty({ description: 'Cliente que recibe los documentos que le falten' })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  id_cliente_destino: number;
}

export class ImportarDocumentosQueryDto {
  @ApiPropertyOptional({ default: false, description: 'false = solo la vista previa (no escribe nada); true = importa' })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  confirmar?: boolean;
}

export const ESTADOS_FILA_IMPORTACION = ['LISTA', 'NO_ENCONTRADA', 'AMBIGUA', 'SIN_LISTA_CLIENTE', 'YA_TIENE_CONTROL'] as const;
export type EstadoFilaImportacion = (typeof ESTADOS_FILA_IMPORTACION)[number];

export class DocumentoImportadoDto {
  @ApiProperty() codigo: string;
  @ApiProperty() nombre: string;
  @ApiProperty({ enum: ESTADOS_DOCUMENTO }) estado: EstadoDocumento;
  @ApiPropertyOptional({ nullable: true, type: String }) motivo: string | null;
}

export class ObraImportacionDto {
  @ApiProperty({ example: 'TAMBO' }) hoja: string;
  @ApiProperty({ description: 'Fila del Excel (desde 1)' }) fila: number;
  @ApiProperty({ description: 'Lo que dice el archivo' }) obra: string;
  @ApiProperty({ enum: ESTADOS_FILA_IMPORTACION }) resultado: EstadoFilaImportacion;
  @ApiPropertyOptional({ nullable: true, type: Number }) id_centro_costo: number | null;
  @ApiPropertyOptional({ nullable: true, type: String }) centro_costo: string | null;
  @ApiProperty({ type: [DocumentoImportadoDto], description: 'Lo que se cargaría (solo con resultado LISTA)' }) documentos: DocumentoImportadoDto[];
  @ApiProperty({ type: [String], description: 'Textos del Excel que no se reconocieron: el documento queda Pendiente' }) no_reconocidos: string[];
}

export class ResumenImportacionDocumentosDto {
  @ApiProperty() obras_en_excel: number;
  @ApiProperty() listas: number;
  @ApiProperty() no_encontradas: number;
  @ApiProperty() ambiguas: number;
  @ApiProperty() sin_lista_cliente: number;
  @ApiProperty() ya_tienen_control: number;
  @ApiProperty() documentos: number;
  @ApiProperty() no_reconocidos: number;
}

export class VistaPreviaDocumentosDto {
  @ApiProperty() archivo: string;
  @ApiProperty({ description: 'Se puede confirmar: hay al menos una obra lista' }) importable: boolean;
  @ApiProperty({ type: ResumenImportacionDocumentosDto }) resumen: ResumenImportacionDocumentosDto;
  @ApiProperty({ type: [ObraImportacionDto] }) obras: ObraImportacionDto[];
  @ApiProperty({ type: [String], description: 'Hojas del libro que se leyeron (TAMBO, ARUMA, MASS)' }) hojas: string[];
  @ApiProperty({ description: 'false en la vista previa; true cuando ya se escribió' }) importado: boolean;
}
