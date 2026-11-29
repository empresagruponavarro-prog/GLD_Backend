import { HttpException } from '@nestjs/common';
import {
  estadoPaquete,
  exigirPresupuestoAprobado,
  validarConfirmacion,
  validarObservacion,
  validarPropuesta,
  validarRetiro,
  type PaqueteEstado,
  type PaqueteParaDecidir,
} from './estado-paquete.js';

const libre = { cantidad: 1, cubierto: false };
const cubierto = { cantidad: 1, cubierto: true };
const sinCantidad = { cantidad: 0, cubierto: false };
const cot = { id: 7, desactualizada: false };
const vieja = { id: 8, desactualizada: true };

const paquete = (extra: Partial<PaqueteEstado> = {}): PaqueteEstado => ({ modalidad: 'COTIZA', items: [libre], cotizaciones: [], idPropuesta: null, ...extra });

describe('estadoPaquete (§9.3)', () => {
  it.each<[string, Partial<PaqueteEstado>, string]>([
    ['sin cotizaciones', {}, 'SIN_COTIZAR'],
    ['con cotizaciones', { cotizaciones: [cot] }, 'COTIZANDO'],
    ['con propuesta', { cotizaciones: [cot], idPropuesta: 7 }, 'POR_CONFIRMAR'],
    ['con una cotización desactualizada, aunque haya propuesta', { cotizaciones: [cot, vieja], idPropuesta: 7 }, 'DESACTUALIZADO'],
    ['todo con orden registrada', { items: [cubierto, sinCantidad], cotizaciones: [cot, vieja] }, 'ADJUDICADO'],
    ['una parte con orden registrada', { items: [cubierto, libre], cotizaciones: [cot] }, 'PARCIAL'],
    ['parcial con una propuesta nueva', { items: [cubierto, libre], cotizaciones: [cot], idPropuesta: 7 }, 'POR_CONFIRMAR'],
    ['personal propio', { modalidad: 'PERSONAL_PROPIO', cotizaciones: [cot], idPropuesta: 7 }, 'NO_COTIZA'],
    ['otra área', { modalidad: 'OTRA_AREA' }, 'NO_COTIZA'],
    ['vacío', { items: [] }, 'SIN_COTIZAR'],
  ])('%s → %s', (_caso, extra, estado) => {
    expect(estadoPaquete(paquete(extra))).toBe(estado);
  });
});

const decidir = (extra: Partial<PaqueteParaDecidir> = {}): PaqueteParaDecidir => ({
  estadoPpto: 'APROBADO',
  nombre: 'CIVIL',
  modalidad: 'COTIZA',
  items: [libre],
  idPropuesta: null,
  ...extra,
});

/** Código de negocio (o el estado HTTP) del error que lanza. */
const falla = (f: () => unknown): string | number => {
  try {
    f();
  } catch (e) {
    const error = e as HttpException;
    const cuerpo = error.getResponse() as { codigo?: string };
    return cuerpo.codigo ?? error.getStatus();
  }
  return 'OK';
};

describe('Procura solo escribe con el presupuesto aprobado (RN-02)', () => {
  it.each(['EN_DESARROLLO', 'EN_REVISION', 'OBSERVADO', 'ENTREGADO', 'LIQUIDADO', 'ANULADO'])('%s → PRESUPUESTO_NO_APROBADO', (estado) => {
    expect(falla(() => exigirPresupuestoAprobado(estado))).toBe('PRESUPUESTO_NO_APROBADO');
  });

  it('APROBADO pasa', () => {
    expect(falla(() => exigirPresupuestoAprobado('APROBADO'))).toBe('OK');
  });
});

describe('validarPropuesta (RN-14)', () => {
  it('acepta una cotización al día de un paquete con algo por adjudicar', () => {
    expect(falla(() => validarPropuesta(decidir(), cot))).toBe('OK');
    expect(falla(() => validarPropuesta(decidir({ items: [cubierto, libre], idPropuesta: 3 }), cot))).toBe('OK');
  });

  it.each<[string, Partial<PaqueteParaDecidir>, typeof cot | undefined, string | number]>([
    ['presupuesto en edición', { estadoPpto: 'EN_DESARROLLO' }, cot, 'PRESUPUESTO_NO_APROBADO'],
    ['paquete que no se cotiza', { modalidad: 'OTRA_AREA' }, cot, 'PAQUETE_NO_COTIZA'],
    ['cotización ajena', {}, undefined, 400],
    ['sin ítems con cantidad', { items: [sinCantidad] }, cot, 'PAQUETE_VACIO'],
    ['ya adjudicado', { items: [cubierto] }, cot, 'PAQUETE_ADJUDICADO'],
    ['cotización desactualizada', {}, vieja, 'COTIZACION_DESACTUALIZADA'],
  ])('rechaza %s', (_caso, extra, elegida, codigo) => {
    expect(falla(() => validarPropuesta(decidir(extra), elegida))).toBe(codigo);
  });
});

describe('validarConfirmacion, retiro y observación (RN-15, RN-16)', () => {
  it('confirma solo la propuesta vigente', () => {
    expect(falla(() => validarConfirmacion(decidir({ idPropuesta: 7 }), cot))).toBe('OK');
    expect(falla(() => validarConfirmacion(decidir(), cot))).toBe('SIN_PROPUESTA');
    expect(falla(() => validarConfirmacion(decidir({ idPropuesta: 9 }), cot))).toBe('PROPUESTA_CAMBIADA');
    expect(falla(() => validarConfirmacion(decidir({ idPropuesta: 8 }), vieja))).toBe('COTIZACION_DESACTUALIZADA');
    expect(falla(() => validarConfirmacion(decidir({ idPropuesta: 7, estadoPpto: 'ANULADO' }), cot))).toBe('PRESUPUESTO_NO_APROBADO');
  });

  it('retirar exige una propuesta pendiente', () => {
    expect(falla(() => validarRetiro(decidir({ idPropuesta: 7 })))).toBe('OK');
    expect(falla(() => validarRetiro(decidir()))).toBe('SIN_PROPUESTA');
  });

  it('observar exige además el motivo y lo devuelve recortado', () => {
    expect(validarObservacion(decidir({ idPropuesta: 7 }), '  FALTA EL TANQUE ')).toBe('FALTA EL TANQUE');
    expect(falla(() => validarObservacion(decidir({ idPropuesta: 7 }), '   '))).toBe('MOTIVO_REQUERIDO');
    expect(falla(() => validarObservacion(decidir(), 'X'))).toBe('SIN_PROPUESTA');
  });
});
