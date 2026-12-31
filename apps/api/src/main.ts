import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module.js';
import { configureApp, trustProxyHops } from './config/configure-app.js';
import { corsOptions } from './config/cors.js';
import { initErrorReporting } from './observability/error-reporting.js';

async function bootstrap() {
  const reporting = initErrorReporting(process.env);
  const app = await NestFactory.create(AppModule);
  configureApp(app);
  app.enableCors(corsOptions(process.env.WEB_ORIGIN));
  app.enableShutdownHooks();
  await app.listen(process.env.PORT ?? 4000);
  const log = new Logger('Bootstrap');
  log.log(`NODE_ENV=${process.env.NODE_ENV ?? '(unset)'}`);
  log.log(reporting ? 'error reports: on (Sentry)' : 'error reports: off (SENTRY_DSN is not set)');
  const hops = trustProxyHops(process.env.TRUST_PROXY);
  log.log(hops > 0 ? `trust proxy: ${hops} hop(s)` : 'trust proxy: off (X-Forwarded-For is ignored)');
}
await bootstrap();
