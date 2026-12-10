import { Body, Controller, Delete, Get, Param, ParseIntPipe, Patch, Post, Put } from '@nestjs/common';
import { ApiBadRequestResponse, ApiConflictResponse, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Accion, Modulo } from '../../../platform/auth/decorators/permisos.decorator.js';
import { CurrentUser } from '../../../platform/auth/decorators/current-user.decorator.js';
import type { AuthUser } from '../../../platform/auth/jwt/auth-user.js';
import { CentroCostoComunDto, CreateReglaDto, CreateRubroDto, UpdateParametrosDto, UpdateReglaDto, UpdateRubroDto } from './configuracion.dto.js';
import { ConfiguracionHandler } from './configuracion.handler.js';

/**
 * Lo que configura Gerencia (plan 18): rubros de costo, reglas de clasificación, centros de costos de gasto común y parámetros.
 * Ver = módulo `gerencia · ver`; escribir = `gerencia · editar` (también las altas, que son POST: se les fija la acción).
 */
@ApiTags('gerencia / configuración')
@Controller('gerencia/configuracion')
@Modulo('gerencia')
export class ConfiguracionController {
  constructor(private readonly configuracion: ConfiguracionHandler) {}

  @Get()
  @ApiOperation({ summary: 'Rubros, reglas, centros de costos comunes y parámetros en una sola lectura' })
  @ApiOkResponse({ description: 'Toda la configuración del módulo' })
  obtener() {
    return this.configuracion.obtener();
  }

  @Accion('editar')
  @Post('rubros')
  @ApiOperation({ summary: 'Crear un rubro de costo' })
  @ApiConflictResponse({ description: 'Ya existe un rubro con ese código' })
  crearRubro(@Body() dto: CreateRubroDto) {
    return this.configuracion.crearRubro(dto);
  }

  @Patch('rubros/:id')
  @ApiOperation({ summary: 'Editar un rubro (nombre, orden, activo; el bloque y la forma solo si aún no se usa en un mes cerrado)' })
  @ApiConflictResponse({ description: 'COSTO_DIRECTO no se desactiva; un rubro en uso no cambia de bloque ni de forma' })
  actualizarRubro(@Param('id', ParseIntPipe) id: number, @Body() dto: UpdateRubroDto) {
    return this.configuracion.actualizarRubro(id, dto);
  }

  @Accion('editar')
  @Post('reglas')
  @ApiOperation({ summary: 'Crear una regla: «los gastos de este producto / categoría / proveedor / centro de costos / tipo de documento son del rubro R»' })
  @ApiBadRequestResponse({ description: 'El elemento o el rubro no existen' })
  @ApiConflictResponse({ description: 'Ya hay una regla para ese elemento' })
  crearRegla(@Body() dto: CreateReglaDto, @CurrentUser() user?: AuthUser) {
    return this.configuracion.crearRegla(dto, user?.usuario);
  }

  @Patch('reglas/:id')
  @ApiOperation({ summary: 'Cambiar el rubro de una regla o activarla / desactivarla' })
  actualizarRegla(@Param('id', ParseIntPipe) id: number, @Body() dto: UpdateReglaDto) {
    return this.configuracion.actualizarRegla(id, dto);
  }

  @Delete('reglas/:id')
  @ApiOperation({ summary: 'Eliminar una regla (los meses ya cerrados no cambian)' })
  eliminarRegla(@Param('id', ParseIntPipe) id: number) {
    return this.configuracion.eliminarRegla(id);
  }

  @Accion('editar')
  @Post('cc-comunes')
  @ApiOperation({ summary: 'Marcar un centro de costos como de gasto común (su pago ejecutado forma la bolsa del reparto mensual)' })
  @ApiConflictResponse({ description: 'El centro de costos ya tiene un Comercial de obra' })
  marcarCcComun(@Body() dto: CentroCostoComunDto, @CurrentUser() user?: AuthUser) {
    return this.configuracion.marcarCcComun(dto, user?.usuario);
  }

  @Delete('cc-comunes/:idCentroCosto')
  @ApiOperation({ summary: 'Quitar la marca de gasto común de un centro de costos' })
  desmarcarCcComun(@Param('idCentroCosto', ParseIntPipe) idCentroCosto: number) {
    return this.configuracion.desmarcarCcComun(idCentroCosto);
  }

  @Put('parametros')
  @ApiOperation({ summary: 'Umbrales del semáforo y mes de inicio del reparto' })
  @ApiBadRequestResponse({ description: 'AHORRO menor que EN META, o el mes no es AAAA-MM' })
  actualizarParametros(@Body() dto: UpdateParametrosDto, @CurrentUser() user?: AuthUser) {
    return this.configuracion.actualizarParametros(dto, user?.usuario);
  }
}
