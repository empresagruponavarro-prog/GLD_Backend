import { Controller, Get, Param, ParseEnumPipe, Query } from '@nestjs/common';
import { ApiNotFoundResponse, ApiOkResponse, ApiOperation, ApiParam, ApiQuery, ApiTags } from '@nestjs/swagger';
import { Modulo, TambienDesde } from '../../../platform/auth/decorators/permisos.decorator.js';
import { AdjudicadoHandler, AGRUPAR_ADJUDICADO, type AgruparAdjudicado } from './adjudicado.handler.js';

@ApiTags('presupuestos / adjudicado')
@Controller('presupuestos/:idOrCode/adjudicado')
@Modulo('presupuestos')
@ApiParam({ name: 'idOrCode', type: String, description: 'ID (`ppto_Principal.id`) o código (`IdPresupuesto`) del presupuesto' })
export class AdjudicadoController {
  constructor(private readonly handler: AdjudicadoHandler) {}

  @Get()
  @TambienDesde('procura') // plan 14: los reportes del Adjudicado se abren desde Procura
  @ApiOperation({
    summary: 'Presupuesto Adjudicado: el Meta frente a lo adjudicado por fase, subfase e ítem (soles, sin IGV), con la diferencia en monto y en %',
    description: 'Un ítem sin ganador vale lo del Meta. Reemplaza al antiguo «Comercial» como formato de cierre (plan 12, R-01).',
  })
  @ApiQuery({ name: 'agrupar', required: false, enum: ['fase', 'paquete'], description: 'Quiebre por partida y subpartida (por defecto) o por categoría' })
  @ApiOkResponse({ description: 'Árbol con totales por nivel y conteo de ítems adjudicados / sin adjudicar / sin tipo de cambio' })
  @ApiNotFoundResponse({ description: 'El presupuesto no existe' })
  obtener(
    @Param('idOrCode') idOrCode: string,
    @Query('agrupar', new ParseEnumPipe(AGRUPAR_ADJUDICADO, { optional: true })) agrupar?: AgruparAdjudicado,
  ) {
    return this.handler.obtener(idOrCode, agrupar);
  }
}
