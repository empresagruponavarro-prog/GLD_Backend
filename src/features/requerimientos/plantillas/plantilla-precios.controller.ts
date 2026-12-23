import { Body, Controller, Param, ParseIntPipe, Put } from '@nestjs/common';
import { ApiOperation, ApiParam, ApiTags } from '@nestjs/swagger';
import { Modulo } from '../../../platform/auth/decorators/permisos.decorator.js';
import { PreciosPlantillaDto } from './plantilla.dto.js';
import { PlantillaHandler } from './plantilla.handler.js';

/** Proveedor y precio de las plantillas: es de Logística (`operaciones.logistica`), no de quien arma la lista (T-D10). */
@ApiTags('Requerimientos · Plantillas de FUR')
@Controller('requerimientos/plantillas')
@Modulo('operaciones.logistica')
export class PlantillaPreciosController {
  constructor(private readonly handler: PlantillaHandler) {}

  @Put(':id/precios')
  @ApiParam({ name: 'id', type: Number })
  @ApiOperation({ summary: 'Proveedor habitual y precio unitario (sin IGV) de los productos de la plantilla' })
  precios(@Param('id', ParseIntPipe) id: number, @Body() dto: PreciosPlantillaDto) {
    return this.handler.precios(id, dto);
  }
}
