import { Module } from '@nestjs/common';
import { PrismaModule } from '../../prisma/prisma.module.js';
import { AlmacenModule } from '../almacen/almacen.module.js';
import { RequerimientosModule } from '../requerimientos/requerimientos.module.js';
import { AdministracionController } from './administracion/administracion.controller.js';
import { AdministracionHandler } from './administracion/administracion.handler.js';
import { ComprobantesController } from './comprobantes/comprobantes.controller.js';
import { ComprobantesHandler } from './comprobantes/comprobantes.handler.js';
import { DocumentosOrigenController } from './documentos-origen/documentos-origen.controller.js';
import { DocumentosOrigenHandler } from './documentos-origen/documentos-origen.handler.js';
import { RepartoCcController } from './documentos-origen/reparto-cc.controller.js';
import { RepartoCcHandler } from './documentos-origen/reparto-cc.handler.js';
import { HorasAdicionalesController } from './horas-adicionales/horas-adicionales.controller.js';
import { HorasAdicionalesHandler } from './horas-adicionales/horas-adicionales.handler.js';
import { ReversionesProcuraController } from './reversiones-procura/reversiones-procura.controller.js';
import { ReversionesProcuraHandler } from './reversiones-procura/reversiones-procura.handler.js';

@Module({
  imports: [PrismaModule, AlmacenModule, RequerimientosModule],
  controllers: [DocumentosOrigenController, RepartoCcController, AdministracionController, ReversionesProcuraController, HorasAdicionalesController, ComprobantesController],
  providers: [DocumentosOrigenHandler, RepartoCcHandler, AdministracionHandler, ReversionesProcuraHandler, HorasAdicionalesHandler, ComprobantesHandler],
})
export class DocumentosModule {}
