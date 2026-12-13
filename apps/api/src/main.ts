import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module.js';
import { configureApp } from './config/configure-app.js';
import { corsOptions } from './config/cors.js';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  configureApp(app);
  app.enableCors(corsOptions(process.env.WEB_ORIGIN));
  app.enableShutdownHooks();
  await app.listen(process.env.PORT ?? 4000);
  new Logger('Bootstrap').log(`NODE_ENV=${process.env.NODE_ENV ?? '(unset)'}`);
}
await bootstrap();
