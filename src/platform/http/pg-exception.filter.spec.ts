import { type ArgumentsHost, BadRequestException, HttpStatus } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { PgExceptionFilter } from './pg-exception.filter.js';

function createHost(method = 'POST', url = '/api/test') {
  const json = vi.fn();
  const status = vi.fn(() => ({ json }));
  const host = {
    switchToHttp: () => ({
      getResponse: () => ({ status }),
      getRequest: () => ({ method, url }),
    }),
  } as unknown as ArgumentsHost;
  return { host, status, json };
}

describe('PgExceptionFilter', () => {
  const filter = new PgExceptionFilter();

  it('deja pasar HttpException con su status y payload originales', () => {
    const { host, status, json } = createHost();
    const err = new BadRequestException({ message: ['campo requerido'], error: 'Bad Request' });

    filter.catch(err, host);

    expect(status).toHaveBeenCalledWith(HttpStatus.BAD_REQUEST);
    expect(json).toHaveBeenCalledWith(expect.objectContaining({ message: ['campo requerido'] }));
  });

  it('mapea error PostgreSQL 23505 a 409 Conflict', () => {
    const { host, status, json } = createHost();
    filter.catch({ code: '23505', detail: 'Key (ruc) already exists.' }, host);

    expect(status).toHaveBeenCalledWith(HttpStatus.CONFLICT);
    expect(json).toHaveBeenCalledWith({
      statusCode: HttpStatus.CONFLICT,
      message: 'Ya existe un registro con los mismos datos únicos.',
      error: 'Conflict',
    });
  });

  it('mapea error PostgreSQL 23503 anidado en cause a 409 Conflict', () => {
    const { host, status, json } = createHost();
    filter.catch(new Error('query failed', { cause: { code: '23503' } }), host);

    expect(status).toHaveBeenCalledWith(HttpStatus.CONFLICT);
    expect(json).toHaveBeenCalledWith({
      statusCode: HttpStatus.CONFLICT,
      message: 'No se puede completar la operación porque el registro está en uso o referencia un elemento inexistente.',
      error: 'Conflict',
    });
  });

  it.each(['23502', '23514', '22P02'])('mapea error PostgreSQL %s a 400 Bad Request', (code) => {
    const { host, status, json } = createHost();
    filter.catch({ code }, host);

    expect(status).toHaveBeenCalledWith(HttpStatus.BAD_REQUEST);
    expect(json).toHaveBeenCalledWith({
      statusCode: HttpStatus.BAD_REQUEST,
      message: 'Los datos enviados no cumplen las restricciones del sistema.',
      error: 'Bad Request',
    });
  });

  it('devuelve 500 genérico sin filtrar detalles internos ante errores desconocidos', () => {
    const { host, status, json } = createHost('GET', '/secreto');
    filter.catch(new Error('SELECT password FROM usuarios'), host);

    expect(status).toHaveBeenCalledWith(HttpStatus.INTERNAL_SERVER_ERROR);
    expect(json).toHaveBeenCalledWith({
      statusCode: HttpStatus.INTERNAL_SERVER_ERROR,
      message: 'Error interno del servidor.',
      error: 'Internal Server Error',
    });
  });
});
