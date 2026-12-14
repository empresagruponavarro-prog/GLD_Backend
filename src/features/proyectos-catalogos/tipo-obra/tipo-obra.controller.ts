import { Body, Controller, Delete, Get, Param, ParseIntPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiCreatedResponse, ApiOkResponse, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { LecturaCompartida, Modulo } from '../../../platform/auth/decorators/permisos.decorator.js';
import { CreateTipoObraDto, TipoObraDto, UpdateTipoObraDto } from './tipo-obra.dto.js';
import { TipoObraHandler } from './tipo-obra.handler.js';

@ApiTags('proyectos / catálogos / tipos de obra')
@Controller('proyectos/catalogos/tipos-obra')
@Modulo('proyectos.catalogos')
export class TipoObraController {
  constructor(private readonly handler: TipoObraHandler) {}

  @LecturaCompartida() // lo usa el formulario del centro de costo y los filtros de Operaciones y Gerencia
  @Get()
  @ApiOperation({ summary: 'Tipos de obra' })
  @ApiQuery({ name: 'activos', required: false, type: Boolean })
  @ApiOkResponse({ type: TipoObraDto, isArray: true })
  list(@Query('activos') activos?: string) {
    return this.handler.list(activos === 'true');
  }

  @Post()
  @ApiOperation({ summary: 'Crear un tipo de obra' })
  @ApiCreatedResponse({ type: TipoObraDto })
  create(@Body() dto: CreateTipoObraDto) {
    return this.handler.create(dto);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Renombrar, ordenar o activar/desactivar un tipo de obra' })
  @ApiOkResponse({ type: TipoObraDto })
  update(@Param('id', ParseIntPipe) id: number, @Body() dto: UpdateTipoObraDto) {
    return this.handler.update(id, dto);
  }

  @Delete(':id')
  @ApiOperation({ summary: 'Eliminar un tipo de obra que ningún centro de costo usa' })
  remove(@Param('id', ParseIntPipe) id: number) {
    return this.handler.remove(id);
  }
}
