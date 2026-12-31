import { USER_IMPORT_MAX_BYTES } from '@bs23/contracts';
import { type ArgumentMetadata, type INestApplication, ValidationPipe } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { createRequire } from 'node:module';
import type { NextFunction, Request, Response } from 'express';
import helmet from 'helmet';
import { ErrorReportingFilter } from '../observability/error-reporting.filter.js';

// `express` is not a dependency of the API itself (Nest brings it), so it is read from the package that depends on it: the same
// parser Nest uses, with a limit of our own for one route.
const { json } = createRequire(createRequire(import.meta.url).resolve('@nestjs/platform-express'))('express') as typeof import('express');

/**
 * The global pipe strips fields a DTO does not declare. A DTO that must instead REFUSE them (a client that sends a field the API
 * ignores should hear about it) sets `static readonly forbidUnknownFields = true`. The global pipe runs before a controller's own
 * pipe, so without this marker the controller's `forbidNonWhitelisted` would never see the extra field.
 */
export class AppValidationPipe extends ValidationPipe {
  private readonly strict = new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true });

  constructor() {
    super({ whitelist: true, transform: true });
  }

  override transform(value: unknown, metadata: ArgumentMetadata): Promise<unknown> {
    const strict = (metadata.metatype as { forbidUnknownFields?: boolean } | undefined)?.forbidUnknownFields === true;
    return strict ? this.strict.transform(value, metadata) : super.transform(value, metadata);
  }
}

/**
 * TRUST_PROXY is the number of reverse proxies in front of the API (a hop count). Unset, empty or 0 means none: Express then
 * ignores X-Forwarded-For and `request.ip` is the socket address. Anything but a whole number is refused at start, because a
 * guessed value would let a client choose its own IP for the rate limiter.
 */
export function trustProxyHops(raw: string | undefined): number {
  const value = raw?.trim() ?? '';
  if (value === '') return 0;
  if (!/^\d{1,2}$/.test(value)) {
    throw new Error('TRUST_PROXY must be a whole number of proxy hops (for example 1), or unset.');
  }
  return Number(value);
}

/**
 * What every entry point of the API shares: security headers, the global ValidationPipe and the generic 400 for a malformed JSON
 * body. main.ts and the e2e apps both call it, so a test runs the app the way production does.
 *
 * helmet's CSP is for a JSON API: nothing may be loaded or framed from a response (default-src 'none', frame-ancestors 'none').
 * Cross-Origin-Resource-Policy is cross-origin, because the web app (another origin) loads profile photos from the API.
 */
export function configureApp(app: INestApplication, options: { trustProxy?: string | undefined } = {}): void {
  const hops = trustProxyHops('trustProxy' in options ? options.trustProxy : process.env.TRUST_PROXY);
  if (hops > 0) (app.getHttpAdapter().getInstance() as { set(name: string, value: unknown): void }).set('trust proxy', hops);
  app.use(
    helmet({
      contentSecurityPolicy: {
        useDefaults: false,
        directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"], baseUri: ["'none'"], formAction: ["'none'"] },
      },
      crossOriginResourcePolicy: { policy: 'cross-origin' },
    }),
  );
  (app.getHttpAdapter().getInstance() as { disable(name: string): void }).disable('x-powered-by');
  app.useGlobalPipes(new AppValidationPipe());
  // Reports an unexpected (5xx) error when SENTRY_DSN is set, then answers as Nest always did. Nothing changes without a DSN.
  app.useGlobalFilters(new ErrorReportingFilter(app.getHttpAdapter()));
  // The user upload sends the corrected rows of a file of up to 5 MB, so that ONE route (POST /auth/accounts/imports) reads a bigger JSON body.
  // This parser comes before the one below: once it has read a body, the other leaves it alone. Every other route keeps the default limit.
  const importJson = json({ limit: USER_IMPORT_MAX_BYTES });
  app.use('/auth/accounts/imports', (req: Request, res: Response, next: NextFunction) => (req.method === 'POST' && req.path === '/' ? importJson(req, res, next) : next()));
  // The JSON parser is registered here, ahead of Nest's own, so its error handler can follow it. Nest turns a parse error into a
  // BadRequestException that carries the parser's message (it names the position of the fault), and by then the type is lost.
  (app as NestExpressApplication).useBodyParser('json');
  app.use((error: unknown, _req: Request, res: Response, next: NextFunction) => {
    if ((error as { type?: unknown } | null)?.type === 'entity.parse.failed') {
      res.status(400).json({ statusCode: 400, error: 'Bad Request', message: 'The request body is not valid.' });
      return;
    }
    next(error);
  });
}
