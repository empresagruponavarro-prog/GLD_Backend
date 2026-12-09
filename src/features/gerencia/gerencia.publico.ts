import { Injectable } from '@nestjs/common';
import { AlmacenSql, type Tx } from '../almacen/shared/almacen-sql.js';
import { buscarObra } from './fuentes/obras.js';
import { FotoService } from './liquidacion/foto.service.js';

export interface SeccionDosierGerencia {
  disponible: boolean;
  referencias: string[];
  nota?: string;
}

/**
 * Lo que el resto del sistema usa del módulo Gerencial (plan 18, §9.1): el requisito `COSTOS` de «Liquidar», la foto económica y la
 * sección del dosier. Es la única puerta (junto con el módulo de Nest) y la reexporta `publico.ts`.
 */
@Injectable()
export class GerenciaPublico {
  constructor(
    private readonly sql: AlmacenSql,
    private readonly fotos: FotoService,
  ) {}

  /** Meses de costos sin cerrar que impiden liquidar la obra (RN-15); `[]` si no hay ninguno. */
  costosPendientes(idCentroCosto: number): Promise<string[]> {
    return this.fotos.costosPendientes(idCentroCosto);
  }

  /** Guarda la foto económica dentro de la transacción de «Liquidar». */
  congelarFoto(tx: Tx, idCentroCosto: number, usuario?: string): Promise<boolean> {
    return this.fotos.congelar(tx, idCentroCosto, usuario);
  }

  /** La sección «Resultado económico» del dosier: disponible cuando la obra tiene un presupuesto aprobado. */
  async seccionDosier(idCentroCosto: number): Promise<SeccionDosierGerencia> {
    const obra = await buscarObra(this.sql, idCentroCosto);
    if (!obra) return { disponible: false, referencias: [], nota: 'La obra todavía no tiene un presupuesto aprobado' };
    const foto = await this.fotos.leer(idCentroCosto);
    return { disponible: true, referencias: [String(idCentroCosto), foto ? 'Foto al liquidar' : 'Vista actual'] };
  }
}
