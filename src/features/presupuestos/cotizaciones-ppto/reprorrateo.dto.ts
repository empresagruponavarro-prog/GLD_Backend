import { ApiProperty } from '@nestjs/swagger';

export class CotizacionOmitidaDto {
  @ApiProperty() id_cotizacion: number;
  @ApiProperty({ example: 'COT-2026-000123' }) numero: string;
  @ApiProperty({
    enum: ['ORDEN_REGISTRADA', 'ALCANCE_CAMBIADO', 'SIN_BASE_PARA_REPARTIR'],
    description:
      'ORDEN_REGISTRADA: sostiene una orden registrada, así que no se toca. ' +
      'ALCANCE_CAMBIADO: ya no corresponde a los ítems del paquete; procura escribe el total nuevo del proveedor. ' +
      'SIN_BASE_PARA_REPARTIR: el paquete ya no tiene ítems con cantidad o con costo Meta sobre el cual repartir el total.',
  })
  motivo: 'ORDEN_REGISTRADA' | 'ALCANCE_CAMBIADO' | 'SIN_BASE_PARA_REPARTIR';
}

/**
 * Lo que pasó con las cotizaciones de los paquetes cuando cambió lo que las sostiene (precio Meta, cantidades o ítems). El total que dio
 * cada proveedor no cambia; solo cómo se reparte entre los ítems (plan 11, D-5).
 */
export class ReprorrateoResponseDto {
  @ApiProperty({ description: 'Cotizaciones cuyas líneas se volvieron a repartir (solo las que realmente cambiaron)' })
  actualizadas: number;

  @ApiProperty({ type: () => [CotizacionOmitidaDto], description: 'Cotizaciones que no se tocaron, y por qué' })
  omitidas: CotizacionOmitidaDto[];
}
