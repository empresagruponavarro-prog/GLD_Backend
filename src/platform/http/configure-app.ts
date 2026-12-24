import { type INestApplication, ValidationPipe } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import helmet from 'helmet';
import { origenesCors } from './cors.js';

export function debeMontarSwagger(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.NODE_ENV !== 'production' || env.SWAGGER_ENABLED === 'true';
}

/**
 * Configuración HTTP compartida de la aplicación:
 * - Cabeceras de seguridad con `helmet` (CSP desactivada para compatibilidad con Swagger UI).
 * - CORS controlado por `CORS_ORIGENES`.
 * - `ValidationPipe` con `whitelist` y `transform` (sin `forbidNonWhitelisted` para no romper payloads heredados).
 * - `enableShutdownHooks()` para cierre limpio del pool de PostgreSQL.
 * - Swagger (`/api`) solo fuera de producción o con `SWAGGER_ENABLED=true`.
 */
export function configureApp(app: INestApplication, env: NodeJS.ProcessEnv = process.env): void {
  app.use(helmet({ contentSecurityPolicy: false }));

  app.enableCors({
    origin: origenesCors(env),
    credentials: true,
  });

  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
  app.enableShutdownHooks();

  if (debeMontarSwagger(env)) {
    const config = new DocumentBuilder()
      .setTitle('GLD Api')
      .setDescription('GLD Api documentation')
      .setVersion('1.0')
      .addBearerAuth()
      .addSecurityRequirements('bearer')
      .build();

    const documentFactory = () => SwaggerModule.createDocument(app, config);
    SwaggerModule.setup('api', app, documentFactory, {
      swaggerOptions: { persistAuthorization: true },
    });
  }
}
