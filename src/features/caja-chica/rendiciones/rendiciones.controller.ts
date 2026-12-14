import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, ParseIntPipe, Post, Query } from '@nestjs/common';
import { ApiConflictResponse, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { Accion, Modulo } from '../../../platform/auth/decorators/permisos.decorator.js';
import { CurrentUser } from '../../../platform/auth/decorators/current-user.decorator.js';
import type { AuthUser } from '../../../platform/auth/jwt/auth-user.js';
import { ArmarRendicionDto, ObservarRendicionDto } from './rendiciones.dto.js';
import { RendicionesHandler } from './rendiciones.handler.js';

/**
 * Rendiciones de caja chica. Armar y enviar = «crear» (quien tiene el fondo); observar y aprobar = «aprobar» (Administración);
 * anular = «anular». Al aprobar nace un documento CCH por empresa: Tesorería los programa y los paga en su circuito y, al pagarse todos, el fondo se repone.
 */
@ApiTags('caja chica / rendiciones')
/**
 * Armar, enviar, observar y aprobar solo piden «ver» en el guard: el handler exige el permiso del módulo o, en el fondo fijo, ser su
 * responsable (armar y enviar) o el jefe de proyecto de la obra (observar y aprobar).
 */
@Controller('caja-chica/rendiciones')
@Modulo('caja-chica')
export class RendicionesController {
  constructor(private readonly handler: RendicionesHandler) {}

  @Get()
  @ApiOperation({ summary: 'Rendiciones, de un fondo si se indica' })
  @ApiQuery({ name: 'id_fondo', required: false, type: Number })
  listar(@Query('id_fondo') idFondo?: string) {
    return this.handler.listar(idFondo ? Number(idFondo) : undefined);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Una rendición con sus gastos (también sirve para imprimirla)' })
  detalle(@Param('id', ParseIntPipe) id: number) {
    return this.handler.detalle(id);
  }

  @Accion('ver')
  @Post()
  @ApiOperation({ summary: 'Armar una rendición con los gastos sin rendir del rango de fechas' })
  @ApiConflictResponse({ description: 'No hay gastos sin rendir en el rango o el fondo está cerrado' })
  armar(@Body() dto: ArmarRendicionDto, @CurrentUser() user?: AuthUser) {
    return this.handler.crear(dto, user);
  }

  @Accion('ver')
  @Post(':id/enviar')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Enviar la rendición a revisión (también reenviar una observada)' })
  enviar(@Param('id', ParseIntPipe) id: number, @CurrentUser() user?: AuthUser) {
    return this.handler.cambiar(id, 'enviar', user);
  }

  @Accion('ver')
  @Post(':id/observar')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Devolver la rendición con una observación' })
  observar(@Param('id', ParseIntPipe) id: number, @Body() dto: ObservarRendicionDto, @CurrentUser() user?: AuthUser) {
    return this.handler.cambiar(id, 'observar', user, dto.comentario);
  }

  @Accion('aprobar')
  @Post(':id/revisar')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Administración recibe y verifica las boletas (paso previo a aprobar)' })
  revisar(@Param('id', ParseIntPipe) id: number, @CurrentUser() user?: AuthUser) {
    return this.handler.revisar(id, user);
  }

  @Accion('ver')
  @Post(':id/aprobar')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Aprobar la rendición: queda lista para que Tesorería la pague' })
  aprobar(@Param('id', ParseIntPipe) id: number, @CurrentUser() user?: AuthUser) {
    return this.handler.cambiar(id, 'aprobar', user);
  }

  @Accion('anular')
  @Post(':id/anular')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Anular una rendición en revisión o aprobada (sus gastos vuelven a quedar sin rendir)' })
  anular(@Param('id', ParseIntPipe) id: number, @Body() dto: ObservarRendicionDto, @CurrentUser() user?: AuthUser) {
    return this.handler.cambiar(id, 'anular', user, dto.comentario);
  }

  @Delete(':id')
  @ApiOperation({ summary: 'Eliminar una rendición en borrador' })
  eliminar(@Param('id', ParseIntPipe) id: number) {
    return this.handler.eliminar(id);
  }
}
