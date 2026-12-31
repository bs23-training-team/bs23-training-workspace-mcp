import {
  BadRequestException,
  Controller,
  ForbiddenException,
  Get,
  HttpException,
  InternalServerErrorException,
  NotFoundException,
  Param,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { ErrorEvent, NodeOptions } from '@sentry/node';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { configureApp } from '../../../src/config/configure-app.js';
import { SprintError } from '../../../src/modules/sprint/errors.js';
import {
  type ErrorReportingSdk,
  UNKNOWN_ROUTE,
  initErrorReporting,
  isUnexpected,
  maskMessage,
  reportUnexpectedError,
  routePatternOf,
  scrubEvent,
  shortFilename,
} from '../../../src/observability/error-reporting.js';

const DSN = 'https://publickey@sentry.invalid/1';

/** A stand-in for the SDK that records what the code asks of it. Nothing is sent anywhere. */
function fakeSdk() {
  const tags: Array<Record<string, string>> = [];
  const captured: unknown[] = [];
  const init = vi.fn<(options: NodeOptions) => unknown>();
  const sdk: ErrorReportingSdk & { init: typeof init } = {
    init,
    withScope(callback) {
      const current: Record<string, string> = {};
      callback({ setTag: (key, value) => void (current[key] = value) });
      tags.push(current);
    },
    captureException: (error) => void captured.push(error),
  };
  return { sdk, tags, captured };
}

// A start without a DSN switches reporting off again.
afterEach(() => void initErrorReporting({}));

describe('initErrorReporting', () => {
  it.each([[undefined], [''], ['   ']])('stays off and starts nothing when SENTRY_DSN is %j', (dsn) => {
    const { sdk } = fakeSdk();
    expect(initErrorReporting({ SENTRY_DSN: dsn }, sdk)).toBe(false);
    expect(sdk.init).not.toHaveBeenCalled();
  });

  it('reports nothing while it is off', () => {
    const { sdk, captured } = fakeSdk();
    initErrorReporting({}, sdk);
    reportUnexpectedError(new Error('boom'), { route: { path: '/a' } });
    expect(captured).toEqual([]);
  });

  it('starts the SDK with every collection switched off when a DSN is set', () => {
    const { sdk } = fakeSdk();
    expect(initErrorReporting({ SENTRY_DSN: ` ${DSN} `, NODE_ENV: 'production' }, sdk)).toBe(true);
    const options = sdk.init.mock.calls[0]![0] as Record<string, unknown>;
    expect(options).toMatchObject({
      dsn: DSN,
      environment: 'production',
      sendDefaultPii: false,
      tracesSampleRate: 0,
      maxBreadcrumbs: 0,
      defaultIntegrations: false,
      enableLogs: false,
      enableMetrics: false,
      includeServerName: false,
      sendClientReports: false,
      skipOpenTelemetrySetup: true,
    });
    expect(options.profilesSampleRate).toBeUndefined();
    expect(options.beforeSendTransaction).toBeTypeOf('function');
    expect((options.beforeSendTransaction as () => unknown)()).toBeNull();
  });

  it('names the environment from SENTRY_ENVIRONMENT, then NODE_ENV, then "development"', () => {
    const environmentOf = (env: Parameters<typeof initErrorReporting>[0]) => {
      const { sdk } = fakeSdk();
      initErrorReporting({ SENTRY_DSN: DSN, ...env }, sdk);
      return (sdk.init.mock.calls[0]![0] as { environment: string }).environment;
    };
    expect(environmentOf({ SENTRY_ENVIRONMENT: 'staging', NODE_ENV: 'production' })).toBe('staging');
    expect(environmentOf({ SENTRY_ENVIRONMENT: ' ', NODE_ENV: 'production' })).toBe('production');
    expect(environmentOf({})).toBe('development');
  });

  it('scrubs every event with beforeSend', () => {
    const { sdk } = fakeSdk();
    initErrorReporting({ SENTRY_DSN: DSN }, sdk);
    const beforeSend = (sdk.init.mock.calls[0]![0] as { beforeSend: (event: ErrorEvent) => ErrorEvent }).beforeSend;
    const event = { type: undefined, user: { email: 'made.up@example.test' }, tags: { route: '/a/:id' } } as ErrorEvent;
    expect(beforeSend(event).user).toBeUndefined();
  });
});

describe('isUnexpected', () => {
  it.each([400, 401, 403, 404, 409, 422, 429])('does not send an HttpException with status %i', (status) => {
    expect(isUnexpected(new HttpException('no', status))).toBe(false);
  });

  it.each([500, 502, 503])('sends an HttpException with status %i', (status) => {
    expect(isUnexpected(new HttpException('no', status))).toBe(true);
  });

  it('does not send a body-parser style error whose status is a 4xx', () => {
    expect(isUnexpected(Object.assign(new Error('request entity too large'), { status: 413, statusCode: 413 }))).toBe(false);
  });

  it('sends what is not an HTTP error at all', () => {
    expect(isUnexpected(new Error('boom'))).toBe(true);
    expect(isUnexpected(new SprintError('INTERNAL', 'x'))).toBe(true);
    expect(isUnexpected('a thrown string')).toBe(true);
    expect(isUnexpected(undefined)).toBe(true);
  });
});

describe('reportUnexpectedError', () => {
  it('does not send a 4xx and sends a 5xx, tagged with the route pattern and the method', () => {
    const { sdk, tags, captured } = fakeSdk();
    initErrorReporting({ SENTRY_DSN: DSN }, sdk);
    const req = { method: 'GET', url: '/directory/users/BS23001?email=a@b.test', route: { path: '/directory/users/:userId' } };
    reportUnexpectedError(new ForbiddenException(), req);
    reportUnexpectedError(new BadRequestException('x'), req);
    expect(captured).toEqual([]);
    const failure = new InternalServerErrorException('nope');
    reportUnexpectedError(failure, req);
    expect(captured).toEqual([failure]);
    expect(tags).toEqual([{ route: '/directory/users/:userId', method: 'GET' }]);
  });

  it('never tags the real address, whatever the request holds', () => {
    const { sdk, tags } = fakeSdk();
    initErrorReporting({ SENTRY_DSN: DSN }, sdk);
    reportUnexpectedError(new Error('boom'), { method: 'GET', url: '/directory/users/BS23001', originalUrl: '/directory/users/BS23001?x=1' });
    expect(tags).toEqual([{ route: UNKNOWN_ROUTE, method: 'GET' }]);
  });

  it('never lets a broken report change the answer', () => {
    const { sdk } = fakeSdk();
    sdk.captureException = () => {
      throw new Error('the report failed');
    };
    initErrorReporting({ SENTRY_DSN: DSN }, sdk);
    expect(() => reportUnexpectedError(new Error('boom'))).not.toThrow();
  });
});

describe('routePatternOf', () => {
  it('is the pattern Express matched', () => {
    expect(routePatternOf({ route: { path: '/directory/users/:userId' } })).toBe('/directory/users/:userId');
  });
  it.each([[undefined], [null], [{}], [{ route: {} }], [{ route: { path: /x/ } }], [{ route: { path: 'no-slash' } }]])('falls back to a fixed text for %j', (req) => {
    expect(routePatternOf(req)).toBe(UNKNOWN_ROUTE);
  });
});

describe('maskMessage', () => {
  it.each([
    ['no account for pm001@bs23.test', 'no account for [email]'],
    ['user BS23001 not found', 'user [user id] not found'],
    ['user 3f2b8c1e-9d4a-4b7e-8c21-0a1b2c3d4e5f not found', 'user [uuid] not found'],
    ['bad token eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ4In0.c2ln', 'bad token [token]'],
    ['Authorization: Bearer abc.def', 'Authorization: Bearer [token]'],
    ['reset 0123456789abcdef0123456789abcdef0123456789abcdef failed', 'reset [token] failed'],
    ['cannot reach postgresql://bs23:secret@db.example.test:5432/app?x=1', 'cannot reach [connection string]'],
    ['GET https://user:secret@host.example.test/x failed', 'GET [url with a login] failed'],
  ])('masks %j', (input, expected) => {
    expect(maskMessage(input)).toBe(expected);
  });

  it('keeps the first line only and a bounded length', () => {
    expect(maskMessage('first line\nwhere: { email: "x@y.test" }\nthird')).toBe('first line');
    expect(maskMessage('word '.repeat(200))).toHaveLength(300);
  });
});

describe('shortFilename', () => {
  it.each([
    ['/Users/someone/work/repo/apps/api/dist/health/health.controller.js', 'apps/api/dist/health/health.controller.js'],
    ['/opt/render/project/src/node_modules/.pnpm/pkg@1/node_modules/pkg/index.js', 'node_modules/pkg/index.js'],
    ['C:\\Users\\someone\\repo\\apps\\api\\dist\\main.js', 'apps/api/dist/main.js'],
    ['/Users/someone/elsewhere/script.js', '…/script.js'],
    ['node:internal/process/task_queues', 'node:internal/process/task_queues'],
    ['app:///dist/main.js', 'app:///dist/main.js'],
  ])('shortens %j', (input, expected) => {
    expect(shortFilename(input)).toBe(expected);
  });
  it('keeps an undefined name undefined', () => {
    expect(shortFilename(undefined)).toBeUndefined();
  });
});

describe('scrubEvent', () => {
  const loaded = (): ErrorEvent =>
    ({
      type: undefined,
      event_id: 'abc',
      timestamp: 1,
      platform: 'node',
      level: 'error',
      environment: 'production',
      release: 'r1',
      server_name: 'render-host-1',
      sdk: { name: 'sentry.javascript.node', version: '10.60.0', integrations: ['x'], packages: [{ name: 'p', version: '1' }] },
      user: { id: 'BS23001', email: 'made.up@example.test', ip_address: '203.0.113.9', username: 'made up' },
      request: {
        method: 'POST',
        url: 'https://api.example.test/directory/users/BS23001?email=made.up@example.test',
        query_string: 'email=made.up@example.test',
        cookies: { refresh: 'cookie-value-1' },
        headers: { authorization: 'Bearer header-token-1', cookie: 'refresh=cookie-value-1', 'x-forwarded-for': '203.0.113.9' },
        data: { name: 'Made Up Person', password: 'not-a-real-password' },
      },
      breadcrumbs: [{ message: 'GET /directory/users/BS23001' }],
      extra: { body: { email: 'made.up@example.test' } },
      contexts: { trace: { trace_id: 't' }, os: { name: 'Mac' }, device: { name: 'host' } },
      modules: { pkg: '1.0.0' },
      fingerprint: ['x'],
      tags: { route: '/directory/users/:userId', method: 'POST', userId: 'BS23001' },
      transaction: 'POST /directory/users/BS23001',
      message: 'sign-in failed for made.up@example.test',
      exception: {
        values: [
          {
            type: 'Error',
            value: 'no user BS23001 (made.up@example.test)\nwhere: { name: "Made Up Person" }',
            mechanism: { type: 'generic', handled: true, data: { secret: 'x' } },
            stacktrace: {
              frames: [
                { filename: '/srv/app/apps/api/dist/x.js', function: 'run', lineno: 3, colno: 4, in_app: true, vars: { email: 'made.up@example.test' }, context_line: 'const email = "made.up@example.test";', pre_context: ['a'], post_context: ['b'], abs_path: '/Users/someone/x.js' },
              ],
            },
          },
        ],
      },
    }) as unknown as ErrorEvent;

  it('keeps the route pattern and nothing that names a person or a request', () => {
    const clean = scrubEvent(loaded());
    expect(clean.request).toEqual({ method: 'POST', url: '/directory/users/:userId' });
    expect(clean.transaction).toBe('POST /directory/users/:userId');
    expect(clean.tags).toEqual({ route: '/directory/users/:userId', method: 'POST' });
    for (const field of ['user', 'breadcrumbs', 'extra', 'contexts', 'server_name', 'modules', 'fingerprint'] as const) {
      expect(clean[field], field).toBeUndefined();
    }
    expect(clean.sdk).toEqual({ name: 'sentry.javascript.node', version: '10.60.0' });
  });

  it('removes the body, cookies, headers and query string even when they were set', () => {
    const request = scrubEvent(loaded()).request as Record<string, unknown>;
    for (const field of ['data', 'cookies', 'headers', 'query_string', 'env']) expect(request[field], field).toBeUndefined();
  });

  it('keeps where the error happened and masks what it says', () => {
    const [value] = scrubEvent(loaded()).exception!.values!;
    expect(value!.type).toBe('Error');
    expect(value!.value).toBe('no user [user id] ([email])');
    expect(value!.mechanism).toEqual({ type: 'generic', handled: true });
    expect(value!.stacktrace!.frames).toEqual([{ filename: 'apps/api/dist/x.js', function: 'run', module: undefined, lineno: 3, colno: 4, in_app: true }]);
    expect(scrubEvent(loaded()).message).toBe('sign-in failed for [email]');
  });

  it('puts the fixed text where there is no route', () => {
    const event = loaded();
    event.tags = {};
    expect(scrubEvent(event).request).toEqual({ url: UNKNOWN_ROUTE });
    expect(scrubEvent(event).transaction).toBe(UNKNOWN_ROUTE);
  });

  it('serialises without any of the made-up values', () => {
    const text = JSON.stringify(scrubEvent(loaded()));
    for (const secret of ['made.up@example.test', 'BS23001', '203.0.113.9', 'cookie-value-1', 'header-token-1', 'Made Up Person', 'not-a-real-password', 'render-host-1', '/Users/someone', '/srv/app']) {
      expect(text, secret).not.toContain(secret);
    }
  });
});

describe('through the Nest app (the global filter)', () => {
  @Controller()
  class BoomController {
    @Get('boom/:id')
    boom(@Param('id') id: string): never {
      throw new Error(`boom for ${id}`);
    }
    @Get('down/:id')
    down(): never {
      throw new ServiceUnavailableException('db down');
    }
    @Get('missing/:id')
    missing(): never {
      throw new NotFoundException('no such thing');
    }
    @Get('denied/:id')
    denied(): never {
      throw new ForbiddenException();
    }
    @Get('anon/:id')
    anon(): never {
      throw new UnauthorizedException();
    }
  }

  async function appWith(fake: ReturnType<typeof fakeSdk>) {
    initErrorReporting({ SENTRY_DSN: DSN }, fake.sdk);
    const moduleRef = await Test.createTestingModule({ controllers: [BoomController] }).compile();
    const app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();
    return app;
  }

  it('reports a 500 and a 503 once each, with the route pattern, and answers as before', async () => {
    const fake = fakeSdk();
    const app = await appWith(fake);
    const boom = await request(app.getHttpServer()).get('/boom/BS23001?email=made.up@example.test');
    expect(boom.status).toBe(500);
    expect(boom.body).toEqual({ statusCode: 500, message: 'Internal server error' });
    const down = await request(app.getHttpServer()).get('/down/BS23002');
    expect(down.status).toBe(503);
    expect(down.body).toMatchObject({ statusCode: 503, message: 'db down' });
    expect(fake.captured).toHaveLength(2);
    expect(fake.tags).toEqual([
      { route: '/boom/:id', method: 'GET' },
      { route: '/down/:id', method: 'GET' },
    ]);
    await app.close();
  });

  it('does not report a 4xx', async () => {
    const fake = fakeSdk();
    const app = await appWith(fake);
    for (const [path, status] of [['/missing/1', 404], ['/denied/1', 403], ['/anon/1', 401], ['/no-such-route', 404]] as const) {
      expect((await request(app.getHttpServer()).get(path)).status).toBe(status);
    }
    expect(fake.captured).toEqual([]);
    await app.close();
  });

  it('answers the same when reports are off, and sends nothing', async () => {
    const fake = fakeSdk();
    const moduleRef = await Test.createTestingModule({ controllers: [BoomController] }).compile();
    const app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();
    const boom = await request(app.getHttpServer()).get('/boom/1');
    expect(boom.status).toBe(500);
    expect(boom.body).toEqual({ statusCode: 500, message: 'Internal server error' });
    expect(fake.captured).toEqual([]);
    await app.close();
  });
});
