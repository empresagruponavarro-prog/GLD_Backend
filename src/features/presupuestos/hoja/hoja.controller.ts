import { Body, Controller, Param, Put } from '@nestjs/common';
import { ApiBadRequestResponse, ApiConflictResponse, ApiNotFoundResponse, ApiOkResponse, ApiOperation, ApiParam, ApiTags } from '@nestjs/swagger';
import { Modulo } from '../../../platform/auth/decorators/permisos.decorator.js';
import { GuardarHojaDto, HojaGuardadaResponseDto } from './hoja.dto.js';
import { HojaPresupuestoHandler } from './hoja.handler.js';

/** La hoja se lee con `GET presupuestos/:idOrCode/meta`. */
@ApiTags('presupuestos / hoja')
@Controller('presupuestos')
@Modulo('presupuestos')
export class HojaPresupuestoController {
  constructor(private readonly handler: HojaPresupuestoHandler) {}

  @Put(':idOrCode/hoja')
  @ApiOperation({
    summary: 'Guarda las celdas cambiadas de la hoja del presupuesto (Base, Meta, acotaciones y subtítulos), de cualquier subfase',
    description:
      'Todo o nada. Cada cambio lleva en `antes` lo que mostraba la hoja: si ya no es lo guardado, no se escribe nada. ' +
      'Lo que no viene no cambia y nunca se borra un ítem. Devuelve el presupuesto completo ya guardado.',
  })
  @ApiParam({ name: 'idOrCode', description: 'ID numérico o código IdPresupuesto' })
  @ApiOkResponse({ type: HojaGuardadaResponseDto })
  @ApiBadRequestResponse({ description: 'ITEMS_REPETIDOS, FALTA_VALOR_ANTERIOR o un valor inválido' })
  @ApiConflictResponse({ description: 'HOJA_DESACTUALIZADA (con `conflictos`), CANTIDAD_CON_METRADO (con `items`) o PRESUPUESTO_NO_EDITABLE' })
  @ApiNotFoundResponse({ description: 'El presupuesto no existe' })
  guardar(@Param('idOrCode') idOrCode: string, @Body() dto: GuardarHojaDto): Promise<HojaGuardadaResponseDto> {
    return this.handler.guardar(idOrCode, dto);
  }
}
