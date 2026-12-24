import type { INestApplication } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { configureApp, debeMontarSwagger } from './configure-app.js';
import { origenesCors } from './cors.js';

function createFakeApp() {
  return {
    use: vi.fn(),
    enableCors: vi.fn(),
    useGlobalPipes: vi.fn(),
    enableShutdownHooks: vi.fn(),
    getHttpAdapter: vi.fn(),
  } as unknown as INestApplication & {
    use: ReturnType<typeof vi.fn>;
    enableCors: ReturnType<typeof vi.fn>;
    useGlobalPipes: ReturnType<typeof vi.fn>;
    enableShutdownHooks: ReturnType<typeof vi.fn>;
  };
}

describe('configureApp', () => {
  it('monta Swagger por defecto fuera de producción y lo oculta en producción', () => {
    expect(debeMontarSwagger({ NODE_ENV: 'development' })).toBe(true);
    expect(debeMontarSwagger({})).toBe(true);
    expect(debeMontarSwagger({ NODE_ENV: 'production' })).toBe(false);
    expect(debeMontarSwagger({ NODE_ENV: 'production', SWAGGER_ENABLED: 'true' })).toBe(true);
  });

  it('aplica helmet, CORS, ValidationPipe y shutdown hooks sin montar Swagger en producción', () => {
    const app = createFakeApp();
    const env = { NODE_ENV: 'production', CORS_ORIGENES: 'http://localhost:4200' };

    configureApp(app, env);

    expect(app.use).toHaveBeenCalledTimes(1);
    expect(app.enableCors).toHaveBeenCalledWith({
      origin: origenesCors(env),
      credentials: true,
    });
    expect(app.useGlobalPipes).toHaveBeenCalledTimes(1);
    expect(app.enableShutdownHooks).toHaveBeenCalledTimes(1);
    expect(app.getHttpAdapter).not.toHaveBeenCalled();
  });
});
