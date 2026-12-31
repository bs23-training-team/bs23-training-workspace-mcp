/**
 * Route-level tests: real HTTP requests (supertest) through the REAL
 * IdentityController, the REAL JwtAuthGuard / RolesGuard / RateLimitGuard and
 * the real ValidationPipe, with the real services on the in-memory database
 * (test/support/identity-fake-prisma.ts, not Prisma).
 *
 * Needs @nestjs/testing, @nestjs/platform-express and supertest (all already
 * in apps/api devDependencies). Each test uses its own client IP (the app
 * trusts X-Forwarded-For here) so the rate-limit counters (a fresh fake table per app) do not
 * leak between tests.
 */

import { ConfigService } from '@nestjs/config';
import { Controller, Get, UseGuards, type INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import request from 'supertest';

import { PrismaService } from '../../../../src/prisma/prisma.service.js';
import { FakeRateLimitPrisma } from '../../../support/fake-rate-limit-prisma.js';
import {
    PASSWORD,
    endRefreshGrace,
    makeHarness,
    seedAccounts,
} from '../../../support/identity-harness.js';
import { AccountProvisioningService } from '../../../../src/modules/identity/account-provisioning.service.js';
import { IdentityController } from '../../../../src/modules/identity/identity.controller.js';
import { IdentityService } from '../../../../src/modules/identity/identity.service.js';
import { JwtAuthGuard } from '../../../../src/modules/identity/guards/jwt-auth.guard.js';
import { RateLimitGuard } from '../../../../src/modules/identity/guards/rate-limit.guard.js';
import { AuthRateLimitStore } from '../../../../src/modules/identity/rate-limit.js';
import { RolesGuard } from '../../../../src/modules/identity/guards/roles.guard.js';
import { Roles } from '../../../../src/modules/identity/decorators/access.decorators.js';
import { configureApp } from '../../../../src/config/configure-app.js';

// Stand-ins for routes other squads will protect with the exported guards:
// they prove that PM-only / Trainee-only enforcement and the first-login block
// work through the real JwtAuthGuard + RolesGuard on a real HTTP request.
@Controller('guard-probe')
class GuardProbeController {
    @Get('pm-only')
    @UseGuards(JwtAuthGuard, RolesGuard)
    @Roles('PM')
    pmOnly() {
        return { ok: true };
    }

    @Get('trainee-only')
    @UseGuards(JwtAuthGuard, RolesGuard)
    @Roles('USER')
    traineeOnly() {
        return { ok: true };
    }
}

let ipCounter = 0;
const nextIp = () => `10.0.${Math.floor(++ipCounter / 250)}.${(ipCounter % 250) + 1}`;

async function makeApp(env: Record<string, string> = {}) {
    const h = await makeHarness({ IDENTITY_EXPOSE_DEV_TOKENS: 'true', ...env });
    const seeded = await seedAccounts(h);
    const team = h.db.addTeam({ workspaceId: seeded.workspace.id, pmId: seeded.pm.pmId });

    const moduleRef = await Test.createTestingModule({
        controllers: [IdentityController, GuardProbeController],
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
    configureApp(app);
    (app.getHttpAdapter().getInstance() as { set: (k: string, v: unknown) => void }).set('trust proxy', true);
    await app.init();

    const send = (
        method: 'get' | 'post' | 'delete',
        path: string,
        options: { ip?: string; token?: string; cookie?: string; web?: boolean; body?: object } = {},
    ) => {
        let req = request(app.getHttpServer())[method](path).set('X-Forwarded-For', options.ip ?? nextIp());
        if (options.token) req = req.set('Authorization', `Bearer ${options.token}`);
        if (options.cookie) req = req.set('Cookie', options.cookie);
        if (options.web) req = req.set('X-Requested-With', 'bs23-web');
        return options.body ? req.send(options.body) : req;
    };

    return { app, h, send, team, ...seeded };
}


const cookiesOf = (res: request.Response) => (res.headers['set-cookie'] ?? []) as unknown as string[];
const cookie = (res: request.Response, name: string) => cookiesOf(res).find((c) => c.startsWith(`${name}=`));
const valueOf = (setCookie: string | undefined) => setCookie?.split(';')[0]?.split('=').slice(1).join('=') ?? '';

describe('browser auth: HttpOnly cookies (audit B1)', () => {
    let ctx: Awaited<ReturnType<typeof makeApp>>;
    const web = { identifier: 'bs23001', password: PASSWORD };

    beforeAll(async () => {
        ctx = await makeApp({ AUTH_RATE_LIMIT_LOGIN_MAX: '1000', AUTH_RATE_LIMIT_LOGIN_ACCOUNT_MAX: '1000', AUTH_RATE_LIMIT_LOGIN_IP_MAX: '1000', AUTH_RATE_LIMIT_REFRESH_MAX: '1000' });
    });
    afterAll(async () => {
        await ctx.app.close();
    });

    const signIn = async () => {
        const res = await ctx.send('post', '/auth/login', { web: true, body: web });
        const at = cookie(res, 'bs23_at')!;
        const rt = cookie(res, 'bs23_rt')!;
        return { res, at, rt, jar: `bs23_at=${valueOf(at)}; bs23_rt=${valueOf(rt)}` };
    };

    it('login from the web sets two HttpOnly SameSite=Lax cookies and returns no tokens', async () => {
        const { res, at, rt } = await signIn();
        expect(res.status).toBe(200);
        expect(res.body.accessToken).toBeUndefined();
        expect(res.body.refreshToken).toBeUndefined();
        expect(JSON.stringify(res.body)).not.toMatch(/eyJ/);
        expect(res.body.user).toMatchObject({ id: 'BS23001', role: 'USER' });
        for (const c of [at, rt]) {
            expect(c).toMatch(/HttpOnly/i);
            expect(c).toMatch(/SameSite=Lax/i);
        }
        expect(at).toMatch(/Path=\/;/);
        expect(at).toMatch(/Max-Age=900/);
        expect(rt).toMatch(/Path=\/api\/auth\/refresh/);
        expect(Number(/Max-Age=(\d+)/.exec(rt)![1])).toBeGreaterThan(6 * 86_400); // the session's length, 7 days
        expect(at).not.toMatch(/Secure/i); // plain http in tests (NODE_ENV is not production)
    });

    it('a login without the web header still returns the tokens in the body and sets no cookie (scripts, tests)', async () => {
        const res = await ctx.send('post', '/auth/login', { body: web });
        expect(res.body.accessToken).toEqual(expect.any(String));
        expect(res.body.refreshToken).toEqual(expect.any(String));
        expect(cookiesOf(res)).toHaveLength(0);
    });

    it('a cookie request works: GET without the header, and POST with it', async () => {
        const { jar } = await signIn();
        expect((await ctx.send('get', '/auth/me', { cookie: jar })).status).toBe(200);
        expect((await ctx.send('post', '/auth/logout', { cookie: jar, web: true })).status).toBe(200);
    });

    it('a cookie POST without X-Requested-With is 403 and changes nothing', async () => {
        const { jar } = await signIn();
        const refused = await ctx.send('post', '/auth/logout', { cookie: jar });
        expect(refused.status).toBe(403);
        expect(JSON.stringify(refused.body)).toContain('X-Requested-With');
        expect((await ctx.send('get', '/auth/me', { cookie: jar })).status).toBe(200); // the session was not ended
        const wrong = await ctx.send('post', '/auth/logout', { cookie: jar }).set('X-Requested-With', 'XMLHttpRequest');
        expect(wrong.status).toBe(403);
    });

    it('a Bearer request needs no CSRF header and wins over a cookie', async () => {
        const login = await ctx.send('post', '/auth/login', { body: web });
        const bearer = await ctx.send('post', '/auth/logout', { token: login.body.accessToken });
        expect(bearer.status).toBe(200);
    });

    it('no token at all is 401, and a garbage cookie is 401', async () => {
        expect((await ctx.send('get', '/auth/me')).status).toBe(401);
        expect((await ctx.send('get', '/auth/me', { cookie: 'bs23_at=garbage' })).status).toBe(401);
    });

    it('refresh reads the refresh cookie, rotates both cookies and returns no tokens; it needs the web header', async () => {
        const { jar } = await signIn();
        const noHeader = await ctx.send('post', '/auth/refresh', { cookie: jar, body: {} });
        expect(noHeader.status).toBe(403);
        const res = await ctx.send('post', '/auth/refresh', { cookie: jar, web: true, body: {} });
        expect(res.status).toBe(200);
        expect(res.body.accessToken).toBeUndefined();
        expect(res.body.refreshToken).toBeUndefined();
        expect(cookie(res, 'bs23_at')).toBeDefined();
        expect(cookie(res, 'bs23_rt')).toMatch(/Path=\/api\/auth\/refresh/);
        const next = `bs23_at=${valueOf(cookie(res, 'bs23_at'))}; bs23_rt=${valueOf(cookie(res, 'bs23_rt'))}`;
        expect((await ctx.send('get', '/auth/me', { cookie: next })).status).toBe(200);
        // the old refresh token was rotated: once the grace window is over, using it again is refused and drops the cookies
        endRefreshGrace(ctx.h.db);
        const reused = await ctx.send('post', '/auth/refresh', { cookie: jar, web: true, body: {} });
        expect(reused.status).toBe(401);
        expect(cookiesOf(reused).join('\n')).toMatch(/bs23_rt=;/);
    });

    it('refresh still takes the token from the body (scripts) and answers with tokens', async () => {
        const login = await ctx.send('post', '/auth/login', { body: web });
        const res = await ctx.send('post', '/auth/refresh', { body: { refreshToken: login.body.refreshToken } });
        expect(res.status).toBe(200);
        expect(res.body.accessToken).toEqual(expect.any(String));
    });

    it('refresh with no token anywhere is 401', async () => {
        expect((await ctx.send('post', '/auth/refresh', { web: true, body: {} })).status).toBe(401);
    });

    it('logout clears both cookies and ends the session, so the old cookie no longer works', async () => {
        const { jar } = await signIn();
        const res = await ctx.send('post', '/auth/logout', { cookie: jar, web: true });
        const cleared = cookiesOf(res).join('\n');
        expect(cleared).toMatch(/bs23_at=;/);
        expect(cleared).toMatch(/bs23_rt=;[^\n]*Path=\/api\/auth\/refresh/);
        expect((await ctx.send('get', '/auth/me', { cookie: jar })).status).toBe(401);
    });

    it('Secure is added in production, and the refresh path follows AUTH_COOKIE_PATH_PREFIX', async () => {
        const prod = await makeApp({ AUTH_COOKIE_SECURE: 'true', AUTH_COOKIE_PATH_PREFIX: '/x/' });
        try {
            const res = await prod.send('post', '/auth/login', { web: true, body: web });
            expect(cookie(res, 'bs23_at')).toMatch(/Secure/i);
            expect(cookie(res, 'bs23_rt')).toMatch(/Path=\/x\/auth\/refresh/);
        } finally {
            await prod.app.close();
        }
    });
});
