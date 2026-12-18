import { Body, Controller, Delete, Get, Param, ParseIntPipe, Patch, Post, Put } from '@nestjs/common';
import { ApiCreatedResponse, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { LecturaCompartida, Modulo } from '../../../platform/auth/decorators/permisos.decorator.js';
import { ActividadDto, AsignarEquivalenciaDto, AsignarGeneralesDto, CreateActividadDto, EquivalenciaDto, UpdateActividadDto } from './actividad.dto.js';
import { ActividadHandler } from './actividad.handler.js';

@ApiTags('proyectos / catálogos / actividades de Operaciones')
@Controller('proyectos/catalogos/actividades')
@Modulo('proyectos.catalogos')
export class ActividadController {
  constructor(private readonly handler: ActividadHandler) {}

  @LecturaCompartida() // la usa la pestaña «Avance de Operaciones» de la obra
  @Get()
  @ApiOperation({ summary: 'Actividades del avance de Operaciones, con las categorías que las alimentan' })
  @ApiOkResponse({ type: ActividadDto, isArray: true })
  list() {
    return this.handler.list();
  }

  @LecturaCompartida()
  @Get('equivalencias')
  @ApiOperation({ summary: 'Qué actividad avanza el paquete de cada categoría; las que no tienen caen en «Otros»' })
  @ApiOkResponse({ type: EquivalenciaDto, isArray: true })
  equivalencias() {
    return this.handler.equivalencias();
  }

  @Put('equivalencias/:idCategoria')
  @ApiOperation({ summary: 'Asignar la actividad que avanza el paquete de una categoría' })
  @ApiOkResponse({ type: EquivalenciaDto })
  asignar(@Param('idCategoria', ParseIntPipe) idCategoria: number, @Body() dto: AsignarEquivalenciaDto) {
    return this.handler.asignarEquivalencia(idCategoria, dto.id_actividad);
  }

  @Delete('equivalencias/:idCategoria')
  @ApiOperation({ summary: 'Quitar la equivalencia de una categoría: su paquete vuelve a «Otros»' })
  quitar(@Param('idCategoria', ParseIntPipe) idCategoria: number) {
    return this.handler.quitarEquivalencia(idCategoria);
  }

  @Post()
  @ApiOperation({ summary: 'Crear una actividad' })
  @ApiCreatedResponse({ type: ActividadDto })
  create(@Body() dto: CreateActividadDto) {
    return this.handler.create(dto);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Renombrar, ordenar o activar/desactivar una actividad («Otros» no se desactiva)' })
  @ApiOkResponse({ type: ActividadDto })
  update(@Param('id', ParseIntPipe) id: number, @Body() dto: UpdateActividadDto) {
    return this.handler.update(id, dto);
  }

  @Put(':id/generales')
  @ApiOperation({ summary: 'Categorías cuyo paquete también promedia esta actividad (preliminares y demolición → civil)' })
  @ApiOkResponse({ type: ActividadDto })
  generales(@Param('id', ParseIntPipe) id: number, @Body() dto: AsignarGeneralesDto) {
    return this.handler.asignarGenerales(id, dto.ids_categoria);
  }

  @Delete(':id')
  @ApiOperation({ summary: 'Eliminar una actividad que ninguna obra usa' })
  remove(@Param('id', ParseIntPipe) id: number) {
    return this.handler.remove(id);
  }
}
