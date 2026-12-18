import { Body, Controller, Get, Param, ParseIntPipe, Post, Put, Query } from '@nestjs/common';
import { ApiOperation, ApiParam, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../../platform/auth/decorators/current-user.decorator.js';
import { Modulo, TambienDesde } from '../../../platform/auth/decorators/permisos.decorator.js';
import { ActualizarPlantillaDto, CrearPlantillaDto, ListarPlantillasQueryDto } from './plantilla.dto.js';
import { PlantillaHandler } from './plantilla.handler.js';

@ApiTags('Requerimientos · Plantillas de FUR')
@Controller('requerimientos/plantillas')
@Modulo('requerimientos.plantillas')
export class PlantillaController {
  constructor(private readonly handler: PlantillaHandler) {}

  @Get()
  @TambienDesde('obra', 'operaciones.logistica')
  @ApiOperation({ summary: 'Plantillas por cliente y número de envío, con su estado (Completa / Incompleta)' })
  listar(@Query() q: ListarPlantillasQueryDto) {
    return this.handler.listar(q);
  }

  @Get('grupos')
  @TambienDesde('obra', 'operaciones.logistica')
  @ApiOperation({ summary: 'Grupos (títulos de los cuadros) con los que Logística ordena los materiales (RN-71)' })
  grupos() {
    return this.handler.grupos();
  }

  @Get(':id')
  @TambienDesde('obra', 'operaciones.logistica')
  @ApiParam({ name: 'id', type: Number })
  @ApiOperation({ summary: 'Plantilla con sus líneas' })
  obtener(@Param('id', ParseIntPipe) id: number) {
    return this.handler.obtener(id);
  }

  @Post()
  @ApiOperation({ summary: 'Crear la plantilla de un envío para un cliente (puede quedar «Incompleta» mientras se arma)' })
  crear(@Body() dto: CrearPlantillaDto, @CurrentUser('id') usuario: string) {
    return this.handler.crear(dto, usuario);
  }

  @Put(':id')
  @ApiParam({ name: 'id', type: Number })
  @ApiOperation({ summary: 'Cambiar nombre, estado o la lista de productos y cantidades. No cambia proveedor ni precio (T-D10)' })
  actualizar(@Param('id', ParseIntPipe) id: number, @Body() dto: ActualizarPlantillaDto) {
    return this.handler.actualizar(id, dto);
  }
}
