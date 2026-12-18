import type { Celda, Hoja } from '../importacion/excel-proyecto.js';
import { claveDeObra, interpretarLibroDocumentos } from './excel-documentos.js';

const fila = (...v: (string | null)[]): (Celda | undefined)[] => v.map((x) => (x === null ? undefined : { v: x }));

/** Una hoja como la de TAMBO: título arriba, dos filas de encabezado y las obras debajo. */
const tambo: Hoja = {
  name: 'TAMBO',
  rows: [
    fila('DOCUMENTOS TAMBO'),
    fila(),
    fila('EST.', 'OFICINA TECNICA', 'OBRA', 'FECHA', null, null, 'RESIDENTE', 'PLANO', null, null, 'TAMBO', 'EXP. ELECTRICO', null, 'INDECI', 'INFORME F1', 'DOSSIER', null, null, 'DOSSIER DIGITAL'),
    fila(null, null, 'TIENDAS TAMBO', 'INICIO', 'PRE', 'ENTREGA', null, 'ESPECIALIDADES', 'CCTV', 'ESTRUC.', 'ESTADO', 'DIGITAL', 'FISICO', null, null, 'PREENTREGA', 'ENTREGA', 'OBS.', null),
    fila('TRUE', null, 'TAMBO BALAGUER', null, null, null, 'Dayana', null, null, null, 'ENVIADO', 'ENVIADO', 'APROBADO', 'ENVIADO', 'PENDIENTE', 'ENVIADO', 'PENDIENTE', null, 'ENVIADO'),
    fila('FALSE', null, 'TAMBO CESAR VALLEJO', null, null, null, 'Juan', null, null, null, 'NO SOLICITARON', 'REMODELACIÓN', 'REMODELACIÓN', 'OBSERVADO', 'INCOMPLETO', 'RECIBIDO', 'X', null, 'ABIGAIL CACERES'),
    fila(null, null, null),
  ],
};

describe('interpretarLibroDocumentos (RN-60, RN-67)', () => {
  it('lee la hoja TAMBO por obra y convierte los estados', () => {
    const [h] = interpretarLibroDocumentos([tambo, { name: 'RESTRICCIONES', rows: [] }]);
    expect(h.lista).toBe('TAMBO');
    expect(h.obras.map((o) => o.obra)).toEqual(['TAMBO BALAGUER', 'TAMBO CESAR VALLEJO']);
    const [a, b] = h.obras;
    expect(a.fila).toBe(5);
    expect(a.documentos.EXP_F1.estado).toBe('ENVIADO');
    // Expediente eléctrico = digital y físico: queda el menos avanzado (aquí los dos, enviado y aprobado).
    expect(a.documentos.EXP_ELECTRICO.estado).toBe('ENVIADO');
    expect(a.documentos.INFORME_F1.estado).toBe('PENDIENTE');
    // Dossier físico = solo la preentrega; la columna «entrega» no cuenta.
    expect(a.documentos.DOSSIER_FISICO.estado).toBe('ENVIADO');
    expect(a.documentos.DOSSIER_DIGITAL.estado).toBe('ENVIADO');
    expect(b.documentos.EXP_F1).toEqual({ estado: 'NO_APLICA', motivo: 'NO SOLICITARON' });
    expect(b.documentos.EXP_ELECTRICO).toEqual({ estado: 'NO_APLICA', motivo: 'REMODELACIÓN' });
    expect(b.documentos.INDECI.estado).toBe('OBSERVADO');
    expect(b.documentos.INFORME_F1.estado).toBe('OBSERVADO');
    expect(b.documentos.DOSSIER_FISICO.estado).toBe('ENVIADO');
  });

  it('lo que no reconoce se lista con su documento y no se inventa', () => {
    const [h] = interpretarLibroDocumentos([tambo]);
    expect(h.obras[1].noReconocidos).toEqual([{ codigo: 'DOSSIER_DIGITAL', texto: 'ABIGAIL CACERES' }]);
    expect(h.obras[1].documentos.DOSSIER_DIGITAL).toBeUndefined();
  });

  it('una hoja sin la fila «EST.» no se lee', () => {
    expect(interpretarLibroDocumentos([{ name: 'ARUMA', rows: [fila('otra cosa')] }])).toEqual([]);
  });

  it('compara nombres de obra sin tildes ni signos', () => {
    expect(claveDeObra('Tambo  Balaguer - Chosica')).toBe('TAMBO BALAGUER CHOSICA');
  });
});
