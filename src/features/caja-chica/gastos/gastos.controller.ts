import { Body, Controller, Delete, Get, Param, ParseIntPipe, Post, Query } from '@nestjs/common';
import { ApiConflictResponse, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { Modulo } from '../../../platform/auth/decorators/permisos.decorator.js';
import { CurrentUser } from '../../../platform/auth/decorators/current-user.decorator.js';
import type { AuthUser } from '../../../platform/auth/jwt/auth-user.js';
import { CreateGastoDto } from './gastos.dto.js';
import { GastosHandler } from './gastos.handler.js';

/** Gastos de caja chica, boleta por boleta. */
@ApiTags('caja chica / gastos')
@Controller('caja-chica')
@Modulo('caja-chica')
export class GastosController {
  constructor(private readonly handler: GastosHandler) {}

  @Get('gastos')
  @ApiOperation({ summary: 'Gastos de un fondo, con su situación (sin rendir, en rendición o repuesto)' })
  @ApiQuery({ name: 'id_fondo', required: true, type: Number })
  listar(@Query('id_fondo', ParseIntPipe) idFondo: number) {
    return this.handler.listar(idFondo);
  }

  @Get('destinos')
  @ApiOperation({ summary: 'Obras (centros de costos) para el destino de un gasto' })
  @ApiQuery({ name: 'q', required: false })
  destinos(@Query('q') q?: string) {
    return this.handler.destinos(q);
  }

  @Post('gastos')
  @ApiOperation({ summary: 'Registrar un gasto en el fondo' })
  @ApiConflictResponse({ description: 'Fondo cerrado, comprobante repetido o gasto mayor al saldo sin nota' })
  crear(@Body() dto: CreateGastoDto, @CurrentUser() user?: AuthUser) {
    return this.handler.crear(dto, user);
  }

  @Delete('gastos/:id')
  @ApiOperation({ summary: 'Borrar un gasto que todavía no está en una rendición' })
  eliminar(@Param('id', ParseIntPipe) id: number) {
    return this.handler.eliminar(id);
  }
}
