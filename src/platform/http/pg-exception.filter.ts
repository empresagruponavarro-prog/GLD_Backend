import {
  type ArgumentsHost,
  Catch,
  type ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import type { Request, Response } from 'express';

interface PgErrorShape {
  code?: unknown;
  cause?: unknown;
}

const PG_ERROR_MAP: Readonly<Record<string, { status: HttpStatus; message: string }>> = {
  '23505': {
    status: HttpStatus.CONFLICT,
    message: 'Ya existe un registro con los mismos datos únicos.',
  },
  '23503': {
    status: HttpStatus.CONFLICT,
    message: 'No se puede completar la operación porque el registro está en uso o referencia un elemento inexistente.',
  },
  '23502': {
    status: HttpStatus.BAD_REQUEST,
    message: 'Los datos enviados no cumplen las restricciones del sistema.',
  },
  '23514': {
    status: HttpStatus.BAD_REQUEST,
    message: 'Los datos enviados no cumplen las restricciones del sistema.',
  },
  '22P02': {
    status: HttpStatus.BAD_REQUEST,
    message: 'Los datos enviados no cumplen las restricciones del sistema.',
  },
};

function extractPgCode(exception: unknown): string | null {
  if (!exception || typeof exception !== 'object') return null;
  const err = exception as PgErrorShape;
  if (typeof err.code === 'string' && err.code in PG_ERROR_MAP) {
    return err.code;
  }
  if (err.cause && typeof err.cause === 'object') {
    const cause = err.cause as PgErrorShape;
    if (typeof cause.code === 'string' && cause.code in PG_ERROR_MAP) {
      return cause.code;
    }
  }
  return null;
}

/**
 * Filtro global de excepciones:
 * - Deja pasar `HttpException` intactas (respetando códigos y payloads actuales).
 * - Mapea errores conocidos de PostgreSQL (23505, 23503, 23502, 23514, 22P02) a 409/400.
 * - Registra cualquier otro error como 500 sin filtrar detalles internos al cliente.
 */
@Catch()
export class PgExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(PgExceptionFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const request = ctx.getRequest<Request>();

    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const payload = exception.getResponse();
      if (typeof payload === 'string') {
        response.status(status).json({
          statusCode: status,
          message: payload,
        });
      } else {
        response.status(status).json(payload);
      }
      return;
    }

    const pgCode = extractPgCode(exception);
    if (pgCode) {
      const mapped = PG_ERROR_MAP[pgCode];
      this.logger.warn(`PostgreSQL ${pgCode} en ${request?.method ?? '?'} ${request?.url ?? '?'}`);
      response.status(mapped.status).json({
        statusCode: mapped.status,
        message: mapped.message,
        error: mapped.status === HttpStatus.CONFLICT ? 'Conflict' : 'Bad Request',
      });
      return;
    }

    const detail = exception instanceof Error ? exception.stack ?? exception.message : String(exception);
    this.logger.error(`Error no controlado en ${request?.method ?? '?'} ${request?.url ?? '?'}`, detail);
    response.status(HttpStatus.INTERNAL_SERVER_ERROR).json({
      statusCode: HttpStatus.INTERNAL_SERVER_ERROR,
      message: 'Error interno del servidor.',
      error: 'Internal Server Error',
    });
  }
}
