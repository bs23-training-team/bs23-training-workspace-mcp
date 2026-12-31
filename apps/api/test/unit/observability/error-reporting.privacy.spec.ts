import { Body, Controller, Get, type INestApplication, Param, Post } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import * as Sentry from '@sentry/node';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { configureApp } from '../../../src/config/configure-app.js';
import { initErrorReporting } from '../../../src/observability/error-reporting.js';

/**
 * The REAL Sentry SDK with a transport that keeps what it would have sent in memory: no network, a DSN that points nowhere.
 * Every value below is made up. The test looks at the bytes of the envelope, not at the event object, so it also covers the
 * fields the SDK adds on its own.
 */
const MADE_UP = {
  email: 'ada.example@bs23.test',
  userId: 'BS23777',
  token: 'made-up-bearer-token-aaaaaaaaaaaaaaaaaaaaaaaa',
  cookie: 'made-up-refresh-cookie-value',
  name: 'Ada Example Person',
  password: 'made-up-password-value',
  ip: '203.0.113.77',
  secretQuery: 'made-up-query-secret',
};

@Controller()
class BoomController {
  @Get('directory/users/:userId')
  show(@Param('userId') userId: string): never {
    throw new Error(`could not load ${userId}`);
  }

  @Post('auth/accounts')
  create(@Body() body: { email: string }): never {
    throw new Error(`could not create ${body.email}`);
  }
}

describe('error reports with the real SDK', () => {
  const sent: string[] = [];
  let app: INestApplication;

  beforeAll(async () => {
    expect(
      initErrorReporting({ SENTRY_DSN: 'https://publickey@sentry.invalid/1', SENTRY_ENVIRONMENT: 'test' }, Sentry, {
        transport: (options) =>
          Sentry.createTransport(options, async (envelope) => {
            sent.push(typeof envelope.body === 'string' ? envelope.body : Buffer.from(envelope.body).toString('utf8'));
            return { statusCode: 200 };
          }),
      }),
    ).toBe(true);
    const moduleRef = await Test.createTestingModule({ controllers: [BoomController] }).compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();
  });

  afterAll(async () => {
    await app.close();
    await Sentry.close(2000);
    initErrorReporting({});
  });

  it('sends the route pattern and none of the made-up values, in any field', async () => {
    await request(app.getHttpServer())
      .get(`/directory/users/${MADE_UP.userId}?email=${MADE_UP.email}&secret=${MADE_UP.secretQuery}`)
      .set('Authorization', `Bearer ${MADE_UP.token}`)
      .set('Cookie', `refresh=${MADE_UP.cookie}`)
      .set('X-Forwarded-For', MADE_UP.ip)
      .expect(500);
    await request(app.getHttpServer())
      .post('/auth/accounts?next=' + MADE_UP.secretQuery)
      .set('Authorization', `Bearer ${MADE_UP.token}`)
      .set('Cookie', `refresh=${MADE_UP.cookie}`)
      .send({ email: MADE_UP.email, name: MADE_UP.name, password: MADE_UP.password })
      .expect(500);
    await Sentry.flush(2000);

    const events = sent.filter((body) => body.includes('"type":"event"'));
    expect(events).toHaveLength(2);
    const everything = sent.join('\n');
    expect(everything).toContain('/directory/users/:userId');
    expect(everything).toContain('/auth/accounts');
    for (const [label, value] of Object.entries(MADE_UP)) {
      expect(everything, `the ${label} reached the event`).not.toContain(value);
    }
    // The error's own message was masked, not dropped: where it happened is still readable.
    expect(everything).toContain('could not load [user id]');
    expect(everything).toContain('could not create [email]');
  });

  it('puts only the allowed fields in the event, and sends no transaction or session', () => {
    const [firstEvent] = sent
      .map((body) => body.split('\n').filter((line) => line.startsWith('{')))
      .flat()
      .map((line) => JSON.parse(line) as Record<string, unknown>)
      .filter((part) => 'exception' in part);
    expect(firstEvent).toBeDefined();
    const allowed = new Set(['event_id', 'timestamp', 'platform', 'level', 'environment', 'release', 'sdk', 'transaction', 'tags', 'request', 'exception', 'message']);
    // The SDK may add bookkeeping that is not part of the scrubbed event; none of it can hold request data, and it is listed here so a new field is noticed.
    const bookkeeping = new Set(['sdkProcessingMetadata', '_meta']);
    const extra = Object.keys(firstEvent!).filter((key) => !allowed.has(key) && !bookkeeping.has(key));
    expect(extra).toEqual([]);
    const request = firstEvent!.request as Record<string, unknown>;
    expect(Object.keys(request).sort()).toEqual(['method', 'url']);
    expect(request.url).toBe('/directory/users/:userId');
    expect(sent.some((body) => body.includes('"type":"transaction"') || body.includes('"type":"session"'))).toBe(false);
  });
});
