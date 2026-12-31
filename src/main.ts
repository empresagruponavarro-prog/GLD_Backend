import './platform/db/temporal.js';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module.js';
import { configureApp } from './platform/http/configure-app.js';
import { ampliarCuerpoDeHoja } from './platform/http/cuerpo-hoja.js';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  ampliarCuerpoDeHoja(app);
  configureApp(app, process.env);
  await app.listen(process.env.PORT ?? 3000);
}
await bootstrap();
