import { Body, Controller, Get, HttpCode, HttpStatus, Param, ParseIntPipe, Post } from '@nestjs/common';
import { ApiConflictResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Accion, Modulo, TambienDesde } from '../../../platform/auth/decorators/permisos.decorator.js';
import { CurrentUser } from '../../../platform/auth/decorators/current-user.decorator.js';
import type { AuthUser } from '../../../platform/auth/jwt/auth-user.js';
import { CambiarTopeDto, CerrarFondoFijoDto, ConstituirFondoFijoDto } from './fondo-fijo.dto.js';
import { FondoFijoHandler } from './fondo-fijo.handler.js';

/** Fondo fijo de una obra. Constituir, cambiar el tope y cerrar son de Administración («aprobar»). */
@ApiTags('caja chica / fondo fijo de la obra')
@Controller('operaciones/obra/:idCentroCosto/fondo-fijo')
@Modulo('caja-chica')
export class FondoFijoController {
  constructor(private readonly handler: FondoFijoHandler) {}

  @Get()
  @TambienDesde('obra')
  @ApiOperation({ summary: 'Fondo fijo de la obra: el abierto, los cerrados, la semana pendiente y el gasto por incidencia' })
  resumen(@Param('idCentroCosto', ParseIntPipe) idCentroCosto: number, @CurrentUser() user?: AuthUser) {
    return this.handler.resumen(idCentroCosto, user);
  }

  @Accion('aprobar')
  @Post()
  @ApiOperation({ summary: 'Constituir el fondo fijo (con la obra en ejecución, o por emergencia)' })
  @ApiConflictResponse({ description: 'La obra ya tiene uno abierto, no está en ejecución o el monto distinto no tiene motivo' })
  constituir(@Param('idCentroCosto', ParseIntPipe) idCentroCosto: number, @Body() dto: ConstituirFondoFijoDto, @CurrentUser() user?: AuthUser) {
    return this.handler.constituir(idCentroCosto, dto, user);
  }

  @Accion('aprobar')
  @Post('tope')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Cambiar el tope por gasto (queda registrado con su motivo)' })
  tope(@Param('idCentroCosto', ParseIntPipe) idCentroCosto: number, @Body() dto: CambiarTopeDto, @CurrentUser() user?: AuthUser) {
    return this.handler.cambiarTope(idCentroCosto, dto, user);
  }

  @Accion('aprobar')
  @Post('cerrar')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Registrar la devolución del saldo y cerrar el fondo' })
  @ApiConflictResponse({ description: 'Quedan gastos sin reponer, rendiciones sin terminar o el monto no es el saldo' })
  cerrar(@Param('idCentroCosto', ParseIntPipe) idCentroCosto: number, @Body() dto: CerrarFondoFijoDto, @CurrentUser() user?: AuthUser) {
    return this.handler.cerrar(idCentroCosto, dto, user);
  }
}
