import { Body, Controller, Get, HttpCode, HttpStatus, Param, ParseIntPipe, Post } from '@nestjs/common';
import { ApiOperation, ApiParam, ApiTags } from '@nestjs/swagger';
import { Accion, Modulo, TambienDesde } from '../../../platform/auth/decorators/permisos.decorator.js';
import { CurrentUser } from '../../../platform/auth/decorators/current-user.decorator.js';
import type { AuthUser } from '../../../platform/auth/jwt/auth-user.js';
import { DespacharPrestamoDto, DespacharSalidaDto, DestinoPrestamoDto, IngresoClienteDto } from './envios-despacho.dto.js';
import { EnviosDespachoHandler } from './envios-despacho.handler.js';
import { ArrayMinSize, IsArray, ValidateNested } from 'class-validator';
import { Type } from 'class-transformer';
import { ApiProperty } from '@nestjs/swagger';

export class DestinosPrestamoDto {
  @ApiProperty({ type: [DestinoPrestamoDto] }) @IsArray() @ArrayMinSize(1) @ValidateNested({ each: true }) @Type(() => DestinoPrestamoDto)
  destinos: DestinoPrestamoDto[];
}

/** Lo que sale de almacén con PECOSA (módulo `almacen.salidas`) y lo pendiente de cada envío. */
@ApiTags('Operaciones de Obra · Envíos')
@Controller('operaciones/obra/:idCentroCosto/envios/:idEnvio')
@Modulo('almacen.salidas')
@ApiParam({ name: 'idCentroCosto', type: Number })
@ApiParam({ name: 'idEnvio', type: Number })
export class EnviosSalidaController {
  constructor(private readonly handler: EnviosDespachoHandler) {}

  @Get('pendientes')
  @TambienDesde('obra', 'almacen.prestamos', 'almacen.ingresos')
  @ApiOperation({ summary: 'Lo que falta sacar con PECOSA, prestar o ingresar (material del cliente) en cada línea del envío' })
  pendientes(@Param('idCentroCosto', ParseIntPipe) id: number, @Param('idEnvio', ParseIntPipe) idEnvio: number) {
    return this.handler.pendientes(id, idEnvio);
  }

  @Post('salida')
  @Accion('crear')
  @ApiOperation({ summary: 'PECOSA con lo que se queda en la obra, cargada a la subfase de «Implementación de tienda». Sin líneas: todo lo pendiente' })
  salida(@Param('idCentroCosto', ParseIntPipe) id: number, @Param('idEnvio', ParseIntPipe) idEnvio: number, @Body() dto: DespacharSalidaDto, @CurrentUser() user: AuthUser) {
    return this.handler.despacharSalida(id, idEnvio, dto, user);
  }
}

/** Ingreso del material que entrega el cliente (módulo `almacen.ingresos`): sin costo (RN-46). */
@ApiTags('Operaciones de Obra · Envíos')
@Controller('operaciones/obra/:idCentroCosto/envios/:idEnvio')
@Modulo('almacen.ingresos')
@ApiParam({ name: 'idCentroCosto', type: Number })
@ApiParam({ name: 'idEnvio', type: Number })
export class EnviosIngresoController {
  constructor(private readonly handler: EnviosDespachoHandler) {}

  @Post('ingreso-cliente')
  @Accion('crear')
  @ApiOperation({ summary: 'Ingresa al almacén el material del cliente del envío (INGRESO_CLIENTE a costo 0)' })
  ingreso(@Param('idCentroCosto', ParseIntPipe) id: number, @Param('idEnvio', ParseIntPipe) idEnvio: number, @Body() dto: IngresoClienteDto, @CurrentUser() user: AuthUser) {
    return this.handler.ingresarMaterialCliente(id, idEnvio, dto, user);
  }
}

/** Préstamo de lo que retorna y su destino al terminar la obra (módulo `almacen.prestamos`, RN-74..78). */
@ApiTags('Operaciones de Obra · Envíos')
@Controller('operaciones/obra/:idCentroCosto/envios/:idEnvio')
@Modulo('almacen.prestamos')
@ApiParam({ name: 'idCentroCosto', type: Number })
@ApiParam({ name: 'idEnvio', type: Number })
export class EnviosPrestamoController {
  constructor(private readonly handler: EnviosDespachoHandler) {}

  @Post('prestamo')
  @Accion('crear')
  @ApiOperation({ summary: 'Préstamo de los equipos que retornan, con los días hasta el fin vigente de la obra (RN-74)' })
  prestamo(@Param('idCentroCosto', ParseIntPipe) id: number, @Param('idEnvio', ParseIntPipe) idEnvio: number, @Body() dto: DespacharPrestamoDto, @CurrentUser() user: AuthUser) {
    return this.handler.despacharPrestamo(id, idEnvio, dto, user);
  }

  @Get('retornos')
  @TambienDesde('obra')
  @ApiOperation({ summary: 'Líneas prestadas del envío, lo devuelto y el destino de cada una' })
  retornos(@Param('idCentroCosto', ParseIntPipe) id: number, @Param('idEnvio', ParseIntPipe) idEnvio: number) {
    return this.handler.retornos(id, idEnvio);
  }

  @Post('retornos/destino')
  @Accion('editar')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Da destino a lo prestado: VOLVIO al almacén, pasa a OTRA_OBRA o NO_RETORNO (baja con motivo). Todo o nada' })
  destino(@Param('idCentroCosto', ParseIntPipe) id: number, @Param('idEnvio', ParseIntPipe) idEnvio: number, @Body() dto: DestinosPrestamoDto, @CurrentUser() user: AuthUser) {
    return this.handler.destinar(id, idEnvio, dto.destinos, user);
  }
}
