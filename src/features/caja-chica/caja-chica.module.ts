import { Module } from '@nestjs/common';
import { PrismaModule } from '../../prisma/prisma.module.js';
import { AlmacenModule } from '../almacen/almacen.module.js';
import { PlatformAuthModule } from '../../platform/auth/platform-auth.module.js';
import { FondoFijoController } from './fondo-fijo/fondo-fijo.controller.js';
import { FondoFijoHandler } from './fondo-fijo/fondo-fijo.handler.js';
import { AccesoCajaService } from './shared/acceso-caja.service.js';
import { FondosController } from './fondos/fondos.controller.js';
import { FondosHandler } from './fondos/fondos.handler.js';
import { GastosController } from './gastos/gastos.controller.js';
import { GastosHandler } from './gastos/gastos.handler.js';
import { SincronizarPagosService } from './shared/sincronizar-pagos.service.js';
import { RendicionesController } from './rendiciones/rendiciones.controller.js';
import { RendicionesHandler } from './rendiciones/rendiciones.handler.js';

/**
 * Caja chica (prueba): fondos a cargo de un responsable, gastos boleta por boleta, rendiciones con revisión y pago.
 * Sus tablas (`caja_*`) no tienen llaves hacia el resto, salvo el paquete de obra al que se carga cada parte del gasto (plan 23).
 */
@Module({
  imports: [PrismaModule, AlmacenModule, PlatformAuthModule],
  controllers: [FondosController, GastosController, RendicionesController, FondoFijoController],
  providers: [FondosHandler, GastosHandler, RendicionesHandler, FondoFijoHandler, SincronizarPagosService, AccesoCajaService],
})
export class CajaChicaModule {}
