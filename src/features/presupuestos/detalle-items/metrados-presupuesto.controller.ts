import { Controller, Get, Param } from '@nestjs/common';
import { ApiNotFoundResponse, ApiOkResponse, ApiOperation, ApiParam, ApiTags } from '@nestjs/swagger';
import { Modulo } from '../../../platform/auth/decorators/permisos.decorator.js';
import { MetradosPresupuestoResponseDto } from './metrado.dto.js';
import { MetradosPresupuestoHandler } from './metrados-presupuesto.handler.js';

/** Sin `@TambienDesde('procura')` a propósito: la hoja la entrega Presupuestos; Procura solo consulta la de cada ítem (RN-15). */
@ApiTags('presupuestos / metrados')
@Controller('presupuestos')
@Modulo('presupuestos')
export class MetradosPresupuestoController {
  constructor(private readonly handler: MetradosPresupuestoHandler) {}

  @Get(':idOrCode/metrados')
  @ApiOperation({ summary: 'Hojas de metrados del presupuesto, sin precios, para imprimir o exportar (plan 21)' })
  @ApiParam({ name: 'idOrCode', description: 'ID numérico o código IdPresupuesto' })
  @ApiOkResponse({ type: MetradosPresupuestoResponseDto })
  @ApiNotFoundResponse({ description: 'El presupuesto no existe' })
  metrados(@Param('idOrCode') idOrCode: string): Promise<MetradosPresupuestoResponseDto> {
    return this.handler.metrados(idOrCode);
  }
}
