import './platform/db/temporal.js';
import { NestFactory } from '@nestjs/core';
import { ValidationPipe } from '@nestjs/common';
import { SwaggerModule, DocumentBuilder } from '@nestjs/swagger';
import { AppModule } from './app.module.js';
import { origenesCors } from './platform/http/cors.js';
import { ampliarCuerpoDeHoja } from './platform/http/cuerpo-hoja.js';

async function bootstrap() {
  const app = await NestFactory.create(AppModule)

  app.enableCors({
    origin: origenesCors(process.env),
    credentials: true,
  });

  ampliarCuerpoDeHoja(app);
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));

  const config = new DocumentBuilder()
    .setTitle('GLD Api')
    .setDescription('GLD Api documentation')
    .setVersion('1.0')
    .addBearerAuth()
    .addSecurityRequirements('bearer')
    .build();

  const documentFactory = () => SwaggerModule.createDocument(app, config);
  SwaggerModule.setup('api', app, documentFactory, { swaggerOptions: { persistAuthorization: true } });

  await app.listen(process.env.PORT ?? 3000);
}
await bootstrap();
