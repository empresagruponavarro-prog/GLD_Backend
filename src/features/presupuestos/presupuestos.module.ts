import { Module } from '@nestjs/common';
import { PlatformAuthModule } from '../../platform/auth/platform-auth.module.js';
import { PrismaModule } from '../../prisma/prisma.module.js';
import { AlmacenModule } from '../almacen/almacen.module.js';
import { AprobacionPresupuestoController } from './aprobacion/aprobacion.controller.js';
import { AprobacionPresupuestoHandler } from './aprobacion/aprobacion.handler.js';
import { ConciliarCompromisosService } from './compromisos/conciliar-compromisos.service.js';
import { CompromisosPresupuestoController } from './compromisos/compromisos.controller.js';
import { CompromisosHandler } from './compromisos/compromisos.handler.js';
import { CotizacionPptoController } from './cotizaciones-ppto/cotizacion-ppto.controller.js';
import { CotizacionPptoHandler } from './cotizaciones-ppto/cotizacion-ppto.handler.js';
import { PptoDetalleFasesCateController } from './detalle-fases-cate/detalle-fases-cate.controller.js';
import { PptoDetalleFasesCateHandler } from './detalle-fases-cate/detalle-fases-cate.handler.js';
import { PptoDetalleFasesController } from './detalle-fases/detalle-fases.controller.js';
import { PptoDetalleFasesHandler } from './detalle-fases/detalle-fases.handler.js';
import { PptoFasesCategoriasController } from './fases-categorias/fases-categorias.controller.js';
import { PptoFasesCategoriasHandler } from './fases-categorias/fases-categorias.handler.js';
import { PptoFasesController } from './fases/fases.controller.js';
import { PptoFasesHandler } from './fases/fases.handler.js';
import { PresupuestoHistorialController } from './presupuesto-historial/presupuesto-historial.controller.js';
import { PresupuestoHistorialHandler } from './presupuesto-historial/presupuesto-historial.handler.js';
import { PaquetesCcController } from './paquetes-cc/paquetes-cc.controller.js';
import { PaquetesCcHandler } from './paquetes-cc/paquetes-cc.handler.js';
import { SubfasesController } from './subfases/subfases.controller.js';
import { SubfasesHandler } from './subfases/subfases.handler.js';
import { PresupuestoPrincipalController } from './presupuesto-principal/presupuesto-principal.controller.js';
import { PresupuestoPrincipalHandler } from './presupuesto-principal/presupuesto-principal.handler.js';

import { AplicarPlantillaController } from './plantillas/aplicar-plantilla.controller.js';
import { PlantillasController } from './plantillas/plantillas.controller.js';
import { PlantillasHandler } from './plantillas/plantillas.handler.js';
import { PlantillasItemsController } from './plantillas-items/plantillas-items.controller.js';
import { PlantillasItemsHandler } from './plantillas-items/plantillas-items.handler.js';
import { PptoDetalleItemsController } from './detalle-items/detalle-items.controller.js';
import { PptoDetalleItemsHandler } from './detalle-items/detalle-items.handler.js';
import { MetradosPresupuestoController } from './detalle-items/metrados-presupuesto.controller.js';
import { MetradosPresupuestoHandler } from './detalle-items/metrados-presupuesto.handler.js';
import { ReprorrateoService } from './cotizaciones-ppto/reprorrateo.service.js';
import { PresupuestoMetaController } from './presupuesto-meta/presupuesto-meta.controller.js';
import { PresupuestoMetaHandler } from './presupuesto-meta/presupuesto-meta.handler.js';
import { HojaPresupuestoController } from './hoja/hoja.controller.js';
import { HojaPresupuestoHandler } from './hoja/hoja.handler.js';
import { ResumenCategoriasController } from './resumen-categorias/resumen-categorias.controller.js';
import { ResumenCategoriasHandler } from './resumen-categorias/resumen-categorias.handler.js';
import { ImportarItemizadoController } from './importar-itemizado/importar-itemizado.controller.js';
import { ImportarItemizadoHandler } from './importar-itemizado/importar-itemizado.handler.js';
import { AdjudicadoController } from './adjudicado/adjudicado.controller.js';
import { AdjudicadoHandler } from './adjudicado/adjudicado.handler.js';
import { OperacionesObraModule } from '../operaciones-obra/operaciones-obra.module.js';
import { BandejaProcuraController } from './procura/bandeja.controller.js';
import { PaquetesController } from './procura/paquetes.controller.js';
import { PaquetesHandler } from './procura/paquetes.handler.js';
import { ConfirmacionController } from './procura/confirmacion.controller.js';
import { ConfirmacionHandler } from './procura/confirmacion.handler.js';
import { ReversionController } from './procura/reversion.controller.js';
import { ReversionHandler } from './procura/reversion.handler.js';

@Module({
  imports: [PrismaModule, PlatformAuthModule, AlmacenModule, OperacionesObraModule],
  controllers: [
    PptoFasesController,
    PptoFasesCategoriasController,
    PptoDetalleFasesController,
    PptoDetalleFasesCateController,
    PresupuestoHistorialController,
    PresupuestoPrincipalController,
    AprobacionPresupuestoController,
    SubfasesController,
    PaquetesCcController,
    PlantillasController,
    AplicarPlantillaController,
    PlantillasItemsController,
    PptoDetalleItemsController,
    MetradosPresupuestoController,
    CotizacionPptoController,
    CompromisosPresupuestoController,
    PresupuestoMetaController,
    HojaPresupuestoController,
    ResumenCategoriasController,
    ImportarItemizadoController,
    AdjudicadoController,
    PaquetesController,
    BandejaProcuraController,
    ConfirmacionController,
    ReversionController,
  ],
  providers: [
    PresupuestoPrincipalHandler,
    AprobacionPresupuestoHandler,
    SubfasesHandler,
    PaquetesCcHandler,
    PptoFasesHandler,
    PptoFasesCategoriasHandler,
    PptoDetalleFasesHandler,
    PptoDetalleFasesCateHandler,
    PresupuestoHistorialHandler,
    PlantillasHandler,
    PlantillasItemsHandler,
    PptoDetalleItemsHandler,
    MetradosPresupuestoHandler,
    CotizacionPptoHandler,
    ConciliarCompromisosService,
    CompromisosHandler,
    ReprorrateoService,
    PresupuestoMetaHandler,
    HojaPresupuestoHandler,
    ResumenCategoriasHandler,
    ImportarItemizadoHandler,
    AdjudicadoHandler,
    PaquetesHandler,
    ConfirmacionHandler,
    ReversionHandler,
  ],
  exports: [
    PresupuestoPrincipalHandler,
    PptoFasesHandler,
    PptoFasesCategoriasHandler,
    PptoDetalleFasesHandler,
    PptoDetalleFasesCateHandler,
    PresupuestoHistorialHandler,
  ],
})
export class PresupuestosModule {}
