import './platform/db/temporal.js';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module.js';
import { configureApp } from './platform/http/configure-app.js';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  configureApp(app, process.env);
  await app.listen(process.env.PORT ?? 3000);
}
await bootstrap();
