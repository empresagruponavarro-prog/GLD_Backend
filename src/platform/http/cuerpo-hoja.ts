import type { INestApplication } from '@nestjs/common';
import { json, type NextFunction, type Request, type Response } from 'express';

const RUTA_HOJA = /^\/presupuestos\/[^/]+\/hoja\/?$/i;

/**
 * Express corta los cuerpos JSON en 100 KB. Una hoja de presupuesto pegada completa (plan 22, hasta 2,000 cambios) los pasa, así que solo esa
 * ruta admite 2 MB. Se llama antes de `init()`/`listen()`: el lector general de Nest respeta un cuerpo que ya se leyó.
 */
export function ampliarCuerpoDeHoja(app: INestApplication): void {
  const leer = json({ limit: '2mb' });
  app.use((req: Request, res: Response, next: NextFunction) => {
    if (req.method === 'PUT' && RUTA_HOJA.test(req.path)) leer(req, res, next);
    else next();
  });
}
