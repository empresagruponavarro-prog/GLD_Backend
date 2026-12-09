import { Module } from '@nestjs/common';
import { PrismaModule } from '../../prisma/prisma.module.js';
import { AlmacenModule } from '../almacen/almacen.module.js';
import { FondosController } from './fondos/fondos.controller.js';
import { FondosHandler } from './fondos/fondos.handler.js';
import { GastosController } from './gastos/gastos.controller.js';
import { GastosHandler } from './gastos/gastos.handler.js';
import { SincronizarPagosService } from './shared/sincronizar-pagos.service.js';
import { RendicionesController } from './rendiciones/rendiciones.controller.js';
import { RendicionesHandler } from './rendiciones/rendiciones.handler.js';

/**
 * Caja chica (prueba): fondos a cargo de un responsable, gastos boleta por boleta, rendiciones con revisión y pago.
 * Es autónoma: sus tablas (`caja_*`) no tienen llaves hacia el resto, así que quitar este módulo no afecta a nada más.
 */
@Module({
  imports: [PrismaModule, AlmacenModule],
  controllers: [FondosController, GastosController, RendicionesController],
  providers: [FondosHandler, GastosHandler, RendicionesHandler, SincronizarPagosService],
})
export class CajaChicaModule {}
