/**
 * TRUST_PROXY: with a hop count the rate limiter keys on the client IP from X-Forwarded-For; unset, that header is ignored.
 * Real HTTP through the real IdentityController and RateLimitGuard, on the in-memory database.
 */
import { Logger, type INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { PrismaService } from '../../../src/prisma/prisma.service.js';
import { FakeRateLimitPrisma } from '../../support/fake-rate-limit-prisma.js';
import { makeHarness, seedAccounts } from '../../support/identity-harness.js';
import { AccountProvisioningService } from '../../../src/modules/identity/account-provisioning.service.js';
import { RateLimitGuard } from '../../../src/modules/identity/guards/rate-limit.guard.js';
import { AuthRateLimitStore } from '../../../src/modules/identity/rate-limit.js';
import { JwtAuthGuard } from '../../../src/modules/identity/guards/jwt-auth.guard.js';
import { RolesGuard } from '../../../src/modules/identity/guards/roles.guard.js';
import { IdentityController } from '../../../src/modules/identity/identity.controller.js';
import { IdentityService } from '../../../src/modules/identity/identity.service.js';
import { configureApp, trustProxyHops } from '../../../src/config/configure-app.js';

async function makeApp(trustProxy: string | undefined) {
  const h = await makeHarness({ AUTH_RATE_LIMIT_LOGIN_MAX: '1000', AUTH_RATE_LIMIT_LOGIN_ACCOUNT_MAX: '1000', AUTH_RATE_LIMIT_LOGIN_IP_MAX: '2' });
  await seedAccounts(h);
  const moduleRef = await Test.createTestingModule({
    controllers: [IdentityController],
    providers: [
      { provide: IdentityService, useValue: h.service },
      { provide: AccountProvisioningService, useValue: h.provisioning },
      { provide: JwtService, useValue: h.jwt },
      { provide: ConfigService, useValue: h.config },
      { provide: PrismaService, useValue: h.db },
      JwtAuthGuard,
      RolesGuard,
      { provide: AuthRateLimitStore, useValue: new AuthRateLimitStore(new FakeRateLimitPrisma().asPrisma()) },
      RateLimitGuard,
    ],
  }).compile();
  const app: INestApplication = moduleRef.createNestApplication();
  configureApp(app, { trustProxy });
  await app.init();
  const login = (forwardedFor: string) =>
    request(app.getHttpServer())
      .post('/auth/login')
      .set('X-Forwarded-For', forwardedFor)
      .send({ identifier: 'nobody', password: 'wrong-password-1' });
  return { app, login };
}

describe('trust proxy', () => {
  let app: INestApplication | undefined;
  afterEach(async () => {
    await app?.close();
    vi.restoreAllMocks();
  });

  it('with TRUST_PROXY=1 two forwarded addresses get separate login-ip buckets', async () => {
    const ctx = await makeApp('1');
    app = ctx.app;
    expect((await ctx.login('203.0.113.1')).status).toBe(401);
    expect((await ctx.login('203.0.113.1')).status).toBe(401);
    expect((await ctx.login('203.0.113.1')).status).toBe(429);
    expect((await ctx.login('203.0.113.2')).status).toBe(401);
  });

  it('unset: X-Forwarded-For is ignored, so a changing header does not escape the bucket', async () => {
    const ctx = await makeApp(undefined);
    app = ctx.app;
    expect((await ctx.login('203.0.113.1')).status).toBe(401);
    expect((await ctx.login('203.0.113.2')).status).toBe(401);
    expect((await ctx.login('203.0.113.3')).status).toBe(429);
  });

  it('puts the client IP the limiter uses in the login security_event line', async () => {
    const lines: string[] = [];
    vi.spyOn(Logger.prototype, 'warn').mockImplementation((m: unknown) => void lines.push(String(m)));
    const ctx = await makeApp('1');
    app = ctx.app;
    await ctx.login('203.0.113.9');
    expect(lines.some((l) => l.includes('security_event=login_failed') && l.includes('ip=203.0.113.9'))).toBe(true);
  });

  it('parses the hop count and refuses anything else', () => {
    expect(trustProxyHops(undefined)).toBe(0);
    expect(trustProxyHops('')).toBe(0);
    expect(trustProxyHops('0')).toBe(0);
    expect(trustProxyHops(' 2 ')).toBe(2);
    expect(() => trustProxyHops('true')).toThrow('TRUST_PROXY');
    expect(() => trustProxyHops('-1')).toThrow('TRUST_PROXY');
    expect(() => trustProxyHops('1,2')).toThrow('TRUST_PROXY');
  });
});
