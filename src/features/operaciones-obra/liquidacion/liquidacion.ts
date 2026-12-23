import { ejecucionCompleta, type AvanceDeObra } from '../shared/avance-obra.js';
import type { ResumenPlanos } from '../planos-requeridos/planos-requeridos.js';

/**
 * Liquidación de la obra (GRP S-11, DG6): el centro de costo pasa de `POR LIQUIDAR` a `CERRADO` y la obra queda liquidada.
 * Requiere haber completado la ejecución (100 %), la fecha de fin real y todos los planos obligatorios.
 */
export const ESTADO_POR_LIQUIDAR = 'POR LIQUIDAR';
export const ESTADO_CERRADO = 'CERRADO';

export type CodigoRequisito = 'ESTADO' | 'AVANCE' | 'FIN_REAL' | 'PLANOS' | 'VALORIZACIONES' | 'COSTOS' | 'FONDO_FIJO' | 'ENVIOS' | 'RETORNOS';

export interface Requisito {
  codigo: CodigoRequisito;
  cumplido: boolean;
  mensaje: string;
}

export interface EntradaLiquidacion {
  estadoCc: string | null;
  fechaFinReal: string | null;
  avance: AvanceDeObra;
  planos: ResumenPlanos;
  /**
   * Órdenes de servicio de la obra con un contrato de valorización sin liquidar (plan 12). Sin este dato el requisito no se evalúa (la obra
   * no usa valorizaciones); con `[]` se muestra cumplido.
   */
  contratosAbiertos?: string[];
  /**
   * Meses de costos (Gerencia, plan 18) sin cerrar entre el inicio de la obra y su fin real. Sin este dato el requisito no se evalúa;
   * con `[]` se muestra cumplido.
   */
  costosPendientes?: string[];
  /**
   * Responsables de los fondos fijos de la obra que siguen abiertos (plan 19, RN-29). Sin este dato el requisito no se evalúa; con `[]`
   * se muestra cumplido.
   */
  fondosFijosAbiertos?: string[];
  /**
   * Envíos a la obra sin atender (ni despachados ni cerrados con motivo; plan 20, RN-47), en la forma «N.º nombre». Sin este dato el
   * requisito no se evalúa; con `[]` se muestra cumplido.
   */
  enviosAbiertos?: string[];
  /**
   * Préstamos de los envíos con equipos sin destino (volvieron, pasaron a otra obra o no retornaron; plan 20, RN-78), en la forma
   * «PRE-… (n por destinar)». Sin este dato el requisito no se evalúa; con `[]` se muestra cumplido.
   */
  retornosPendientes?: string[];
  /**
   * Documentos por obra que siguen Pendientes u Observados (plan 20, RN-66), en la forma «nombre (pendiente)». Solo avisa: no bloquea la
   * liquidación. Sin este dato (la obra no activó el control) no hay aviso.
   */
  documentosPendientes?: string[];
}

/** Lo que se avisa pero no impide liquidar (plan 20, RN-66). */
export interface AvisoLiquidacion {
  codigo: 'DOCUMENTOS';
  mensaje: string;
}

export interface SituacionLiquidacion {
  /** El centro de costo ya está cerrado. */
  liquidada: boolean;
  puedeLiquidar: boolean;
  requisitos: Requisito[];
  avisos: AvisoLiquidacion[];
}

export function evaluarLiquidacion(e: EntradaLiquidacion): SituacionLiquidacion {
  const liquidada = e.estadoCc === ESTADO_CERRADO;
  const avanceOk = ejecucionCompleta(e.avance);
  const requisitos: Requisito[] = [
    {
      codigo: 'ESTADO',
      cumplido: e.estadoCc === ESTADO_POR_LIQUIDAR || liquidada,
      mensaje: e.estadoCc === ESTADO_POR_LIQUIDAR || liquidada ? 'El centro de costo está en liquidación' : 'Pase el centro de costo al estado POR LIQUIDAR',
    },
    {
      codigo: 'AVANCE',
      cumplido: avanceOk,
      mensaje: !e.avance.configurada
        ? 'La obra no está en el control de avance: no se exige un avance'
        : avanceOk
          ? 'La ejecución está completa (100 %)'
          : `La obra está al ${Math.floor(e.avance.real)} % de avance: falta completar la ejecución`,
    },
    {
      codigo: 'FIN_REAL',
      cumplido: e.fechaFinReal !== null,
      mensaje: e.fechaFinReal !== null ? `Fin real: ${e.fechaFinReal}` : 'Registre la fecha de fin real',
    },
    {
      codigo: 'PLANOS',
      cumplido: e.planos.completo,
      mensaje: e.planos.completo
        ? 'Están todos los planos obligatorios'
        : `Faltan ${e.planos.faltantes.length} plano(s) obligatorio(s): ${e.planos.faltantes.map((f) => `${f.codigo} ${f.nombre}`).join(', ')}`,
    },
  ];
  if (e.contratosAbiertos !== undefined) {
    const abiertos = e.contratosAbiertos;
    requisitos.push({
      codigo: 'VALORIZACIONES',
      cumplido: abiertos.length === 0,
      mensaje:
        abiertos.length === 0
          ? 'Todos los contratos de valorización están liquidados'
          : `Hay ${abiertos.length} contrato(s) de valorización sin liquidar: ${abiertos.join(', ')}. Apruebe su última valorización o anule la orden`,
    });
  }
  if (e.costosPendientes !== undefined) {
    const meses = e.costosPendientes;
    requisitos.push({
      codigo: 'COSTOS',
      cumplido: meses.length === 0,
      mensaje: meses.length === 0 ? 'Los costos de todos los meses de la obra están cerrados' : `Falta cerrar los costos de ${meses.length === 1 ? 'el mes' : 'los meses'} ${meses.join(', ')} (Gerencia · Cierre mensual)`,
    });
  }
  if (e.fondosFijosAbiertos !== undefined) {
    const abiertos = e.fondosFijosAbiertos;
    requisitos.push({
      codigo: 'FONDO_FIJO',
      cumplido: abiertos.length === 0,
      mensaje:
        abiertos.length === 0
          ? 'La obra no tiene un fondo fijo abierto'
          : `El fondo fijo sigue abierto (a cargo de ${abiertos.join(', ')}): rinda sus gastos, registre la devolución del saldo y ciérrelo`,
    });
  }
  if (e.enviosAbiertos !== undefined) {
    const abiertos = e.enviosAbiertos;
    requisitos.push({
      codigo: 'ENVIOS',
      cumplido: abiertos.length === 0,
      mensaje:
        abiertos.length === 0
          ? 'Todos los envíos a la obra están atendidos'
          : `Hay ${abiertos.length} envío(s) sin atender: ${abiertos.join(', ')}. Despáchelos o ciérrelos con motivo`,
    });
  }
  if (e.retornosPendientes !== undefined) {
    const pendientes = e.retornosPendientes;
    requisitos.push({
      codigo: 'RETORNOS',
      cumplido: pendientes.length === 0,
      mensaje:
        pendientes.length === 0
          ? 'Todo lo prestado tiene su destino (volvió, pasó a otra obra o no retornó)'
          : `Falta dar destino a lo prestado: ${pendientes.join(', ')}`,
    });
  }
  const avisos: AvisoLiquidacion[] = [];
  if (e.documentosPendientes !== undefined && e.documentosPendientes.length > 0) {
    avisos.push({ codigo: 'DOCUMENTOS', mensaje: `Hay ${e.documentosPendientes.length} documento(s) sin enviar: ${e.documentosPendientes.join(', ')}. No impide liquidar` });
  }
  return { liquidada, puedeLiquidar: !liquidada && requisitos.every((r) => r.cumplido), requisitos, avisos };
}
