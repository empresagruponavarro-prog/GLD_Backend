import { Body, Controller, Get, Param, ParseIntPipe, Put } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Modulo, TambienDesde } from '../../../platform/auth/decorators/permisos.decorator.js';
import { CurrentUser } from '../../../platform/auth/decorators/current-user.decorator.js';
import type { AuthUser } from '../../../platform/auth/jwt/auth-user.js';
import { PartidaItemsResponseDto } from '../plantillas-items/plantillas-items.dto.js';
import { PptoDetalleItemsHandler } from './detalle-items.handler.js';
import { MetradoItemResponseDto, SyncPptoItemsDto } from './metrado.dto.js';

@ApiTags('presupuestos / items de partida')
@Controller('presupuestos/categorias-asignadas')
@Modulo('presupuestos')
export class PptoDetalleItemsController {
  constructor(private readonly handler: PptoDetalleItemsHandler) {}

  @Get(':idCat/items')
  @ApiOperation({ summary: '\u00cdtems (productos/servicios) de una partida del presupuesto' })
  @ApiOkResponse({ type: PartidaItemsResponseDto })
  list(@Param('idCat', ParseIntPipe) idCat: number): Promise<PartidaItemsResponseDto> {
    return this.handler.list(idCat);
  }

  @Put(':idCat/items')
  @ApiOperation({ summary: 'Sincroniza el lote completo de \u00edtems de la partida y recalcula su costo directo' })
  @ApiOkResponse({ type: PartidaItemsResponseDto })
  sync(
    @Param('idCat', ParseIntPipe) idCat: number,
    @Body() dto: SyncPptoItemsDto,
    @CurrentUser() user?: AuthUser,
  ): Promise<PartidaItemsResponseDto> {
    return this.handler.sync(idCat, dto, user?.usuario);
  }

  @Get(':idCat/items/:idItem/metrado')
  @TambienDesde('procura') // solo consulta en pantalla (RN-15)
  @ApiOperation({ summary: 'Hoja de metrados de un \u00edtem, con sus parciales y su total (plan 21)' })
  @ApiOkResponse({ type: MetradoItemResponseDto })
  metrado(@Param('idCat', ParseIntPipe) idCat: number, @Param('idItem', ParseIntPipe) idItem: number): Promise<MetradoItemResponseDto> {
    return this.handler.metrado(idCat, idItem);
  }
}
