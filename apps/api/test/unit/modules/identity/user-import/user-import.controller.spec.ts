/**
 * Route-level tests of the user upload: real HTTP requests (supertest) through the REAL controller, the REAL JwtAuthGuard,
 * RolesGuard and RateLimitGuard, the real multer and ValidationPipe, and configureApp. Only UserImportService is a stand-in (its own
 * rules are in user-import.service.spec.ts, and against PostgreSQL in test/user-import.e2e-spec.ts).
 */
import { USER_IMPORT_MAX_BYTES } from '@bs23/contracts';
import type { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import request from 'supertest';

import { configureApp } from '../../../../../src/config/configure-app.js';
import { PrismaService } from '../../../../../src/prisma/prisma.service.js';
import { FakeRateLimitPrisma } from '../../../../support/fake-rate-limit-prisma.js';
import { PASSWORD, makeHarness, seedAccounts } from '../../../../support/identity-harness.js';
import { AccountProvisioningService } from '../../../../../src/modules/identity/account-provisioning.service.js';
import { JwtAuthGuard } from '../../../../../src/modules/identity/guards/jwt-auth.guard.js';
import { RateLimitGuard } from '../../../../../src/modules/identity/guards/rate-limit.guard.js';
import { RolesGuard } from '../../../../../src/modules/identity/guards/roles.guard.js';
import { IdentityService } from '../../../../../src/modules/identity/identity.service.js';
import { AuthRateLimitStore } from '../../../../../src/modules/identity/rate-limit.js';
import { UserImportController } from '../../../../../src/modules/identity/user-import/user-import.controller.js';
import { UserImportService } from '../../../../../src/modules/identity/user-import/user-import.service.js';

let ipCounter = 0;
const nextIp = () => `10.1.${Math.floor(++ipCounter / 250)}.${(ipCounter % 250) + 1}`;

async function makeApp(env: Record<string, string> = {}) {
    const h = await makeHarness(env);
    const seeded = await seedAccounts(h);
    const imports = {
        preview: vi.fn(async (_actor: unknown, _file: unknown, _userType?: unknown) => ({ columns: { matched: [], unknown: [], ignored: [] }, rows: [], summary: { total: 0, create: 0, update: 0, withErrors: 0 } })),
        save: vi.fn(async (_actor: unknown, _body: unknown) => ({ created: 1, updated: 0, emailNotSent: [] })),
    };
    const moduleRef = await Test.createTestingModule({
        controllers: [UserImportController],
        providers: [
            { provide: UserImportService, useValue: imports },
            { provide: AccountProvisioningService, useValue: h.provisioning },
            { provide: IdentityService, useValue: h.service },
            { provide: JwtService, useValue: h.jwt },
            { provide: ConfigService, useValue: h.config },
            { provide: PrismaService, useValue: h.db },
            JwtAuthGuard,
            RolesGuard,
            { provide: AuthRateLimitStore, useValue: new AuthRateLimitStore(new FakeRateLimitPrisma().asPrisma()) },
            RateLimitGuard,
        ],
    }).compile();
    const app: INestApplication = moduleRef.createNestApplication({ logger: false });
    configureApp(app);
    (app.getHttpAdapter().getInstance() as { set: (k: string, v: unknown) => void }).set('trust proxy', true);
    await app.init();

    const token = async (identifier: string) => (await h.service.login({ identifier, password: PASSWORD }, 'test')).accessToken;
    const [pm, user] = [await token('PM001@bs23.test'), await token('BS23001')];
    const ip = nextIp();
    const post = (path: string, who?: string) => {
        const req = request(app.getHttpServer()).post(path).set('X-Forwarded-For', ip);
        return who ? req.set('Authorization', `Bearer ${who}`) : req;
    };
    return { app, h, imports, pm, user, post, ws: seeded.workspace.id };
}

const CSV = Buffer.from('Employee ID,Name\nBS1001,Test User One\n');
const attach = (req: request.Test, buffer = CSV, name = 'users.csv') => req.attach('file', buffer, { filename: name, contentType: 'text/csv' });
const rows = [{ rowNumber: 2, userId: 'BS1001', name: 'Test User One' }];

describe('POST /auth/accounts/imports/preview', () => {
    let ctx: Awaited<ReturnType<typeof makeApp>>;
    beforeAll(async () => {
        ctx = await makeApp({ AUTH_RATE_LIMIT_ACCOUNT_PROVISION_MAX: '1000' });
    });
    afterAll(() => ctx.app.close());
    beforeEach(() => vi.clearAllMocks());

    it('answers 401 without a sign-in and never reaches the service', async () => {
        await attach(ctx.post('/auth/accounts/imports/preview')).expect(401);
        expect(ctx.imports.preview).not.toHaveBeenCalled();
    });

    it('answers 403 to a user who is not a PM', async () => {
        await attach(ctx.post('/auth/accounts/imports/preview', ctx.user)).expect(403);
        expect(ctx.imports.preview).not.toHaveBeenCalled();
    });

    it('gives a PM the answer (200), never cached, with the file and the actor from the token', async () => {
        const res = await attach(ctx.post('/auth/accounts/imports/preview', ctx.pm)).expect(200);
        expect(res.body).toEqual({ columns: { matched: [], unknown: [], ignored: [] }, rows: [], summary: { total: 0, create: 0, update: 0, withErrors: 0 } });
        expect(res.headers['cache-control']).toBe('no-store');
        expect(ctx.imports.preview).toHaveBeenCalledTimes(1);
        const [actor, file] = ctx.imports.preview.mock.calls[0] as unknown as [{ sub: string; role: string; workspaceId: string }, { originalname: string; buffer: Buffer }];
        expect(actor).toMatchObject({ sub: 'PM001', role: 'PM', workspaceId: ctx.ws });
        expect(file.originalname).toBe('users.csv');
        expect(file.buffer.equals(CSV)).toBe(true);
    });

    it('does not take the workspace or the PM from a field of the form', async () => {
        await attach(ctx.post('/auth/accounts/imports/preview', ctx.pm).field('workspaceId', 'ws-evil').field('pmId', 'PM999')).expect(200);
        expect(ctx.imports.preview.mock.calls[0]![0]).toMatchObject({ sub: 'PM001', workspaceId: ctx.ws });
    });

    it('a file over 5 MB is 413 with the message for the PM', async () => {
        const res = await attach(ctx.post('/auth/accounts/imports/preview', ctx.pm), Buffer.alloc(USER_IMPORT_MAX_BYTES + 1024, 0x61)).expect(413);
        expect(res.body.message).toBe('The file is larger than 5 MB.');
        expect(ctx.imports.preview).not.toHaveBeenCalled();
    });

    it('two files, or a file in another field, is 400 "Upload an .xlsx or .csv file."', async () => {
        const two = await ctx.post('/auth/accounts/imports/preview', ctx.pm).attach('file', CSV, 'a.csv').attach('file', CSV, 'b.csv').expect(400);
        expect(two.body.message).toBe('Upload an .xlsx or .csv file.');
        const other = await ctx.post('/auth/accounts/imports/preview', ctx.pm).attach('upload', CSV, 'a.csv').expect(400);
        expect(other.body.message).toBe('Upload an .xlsx or .csv file.');
        expect(ctx.imports.preview).not.toHaveBeenCalled();
    });

    it('without a user type the service gets null (today\'s behaviour); with one it gets that type; an unknown type or an empty field is not a type', async () => {
        await attach(ctx.post('/auth/accounts/imports/preview', ctx.pm)).expect(200);
        expect(ctx.imports.preview.mock.calls[0]![2]).toBeNull();
        await attach(ctx.post('/auth/accounts/imports/preview', ctx.pm).field('userType', 'CENTRAL_RND')).expect(200);
        expect(ctx.imports.preview.mock.calls[1]![2]).toBe('CENTRAL_RND');
        await attach(ctx.post('/auth/accounts/imports/preview', ctx.pm).field('userType', '')).expect(200); // a form that sends an empty field
        expect(ctx.imports.preview.mock.calls[2]![2]).toBeNull();
        for (const bad of ['STUDENT', 'central_rnd', 'PM']) {
            await attach(ctx.post('/auth/accounts/imports/preview', ctx.pm).field('userType', bad)).expect(400);
        }
        expect(ctx.imports.preview).toHaveBeenCalledTimes(3);
    });

    it('a request with no file reaches the service with nothing, which refuses it', async () => {
        await ctx.post('/auth/accounts/imports/preview', ctx.pm).send({ rows }).expect(200);
        expect(ctx.imports.preview.mock.calls[0]![1]).toBeUndefined();
    });
});

describe('POST /auth/accounts/imports', () => {
    let ctx: Awaited<ReturnType<typeof makeApp>>;
    beforeAll(async () => {
        ctx = await makeApp({ AUTH_RATE_LIMIT_ACCOUNT_PROVISION_MAX: '1000' });
    });
    afterAll(() => ctx.app.close());
    beforeEach(() => vi.clearAllMocks());

    it('answers 401 without a sign-in and 403 to a user who is not a PM', async () => {
        await ctx.post('/auth/accounts/imports').send({ rows }).expect(401);
        await ctx.post('/auth/accounts/imports', ctx.user).send({ rows }).expect(403);
        expect(ctx.imports.save).not.toHaveBeenCalled();
    });

    it('gives a PM 201 with the result, never cached, and the actor from the token', async () => {
        const res = await ctx.post('/auth/accounts/imports', ctx.pm).send({ rows }).expect(201);
        expect(res.body).toEqual({ created: 1, updated: 0, emailNotSent: [] });
        expect(res.headers['cache-control']).toBe('no-store');
        // the request of the screen on develop (PR #76): only rows. The new fields are optional and are not added when absent.
        const [actor, body] = ctx.imports.save.mock.calls[0] as unknown as [{ sub: string; workspaceId: string }, { rows: unknown[] }];
        expect(actor).toMatchObject({ sub: 'PM001', workspaceId: ctx.ws });
        expect(body.rows).toEqual(rows);
    });

    it('strips a field the body should not have, such as the workspace, the owner or a password', async () => {
        await ctx
            .post('/auth/accounts/imports', ctx.pm)
            .send({ workspaceId: 'ws-evil', rows: [{ ...rows[0], workspaceId: 'ws-evil', pmId: 'PM999', temporaryPassword: 'Hunter2-hunter2', mustChangePassword: false, durationDays: 9 }] })
            .expect(201);
        const body = ctx.imports.save.mock.calls[0]![1] as unknown as { rows: Record<string, unknown>[]; workspaceId?: string };
        expect(body.rows[0]).toEqual(rows[0]);
        expect(body).not.toHaveProperty('workspaceId');
    });

    it('takes the new optional fields: a user type, a decision for each row, and the users to archive', async () => {
        const archive = { userIds: ['BS3002', 'BS3003'], reason: 'LEFT_COMPANY', note: 'Not in the January list.' };
        await ctx.post('/auth/accounts/imports', ctx.pm).send({ userType: 'CENTRAL_RND', rows: [{ ...rows[0], decision: 'skip' }, { rowNumber: 3, userId: 'BS1002', decision: 'add' }], archive }).expect(201);
        const body = ctx.imports.save.mock.calls[0]![1] as unknown as { userType: string; rows: Record<string, unknown>[]; archive: unknown };
        expect(body.userType).toBe('CENTRAL_RND');
        expect(body.rows.map((r) => r.decision)).toEqual(['skip', 'add']);
        expect(body.archive).toEqual(archive);
    });

    it('answers 400 for a user type, a decision or an archive of the wrong shape', async () => {
        const archive = { userIds: ['BS3002'], reason: 'LEFT_COMPANY', note: 'Note.' };
        for (const body of [
            { userType: 'STUDENT', rows },
            { userType: 5, rows },
            { rows: [{ ...rows[0], decision: 'maybe' }] },
            { rows: [{ ...rows[0], decision: 1 }] },
            { rows, archive: 'BS3002' },
            { rows, archive: { ...archive, userIds: 'BS3002' } },
            { rows, archive: { ...archive, userIds: [5] } },
            { rows, archive: { ...archive, note: 5 } },
            { rows, archive: { ...archive, reason: 5 } },
        ]) {
            await ctx.post('/auth/accounts/imports', ctx.pm).send(body).expect(400);
        }
        expect(ctx.imports.save).not.toHaveBeenCalled();
    });

    it('needs at least one row, each with a row number and an Employee ID of the right type', async () => {
        for (const body of [{}, { rows: [] }, { rows: 'x' }, { rows: [{ userId: 'BS1001' }] }, { rows: [{ rowNumber: 0, userId: 'BS1001' }] }, { rows: [{ rowNumber: 2 }] }, { rows: [{ rowNumber: 2, userId: 'BS1001', teamIds: 'team' }] }, { rows: [{ rowNumber: 2, userId: 'BS1001', name: 5 }] }]) {
            await ctx.post('/auth/accounts/imports', ctx.pm).send(body).expect(400);
        }
        expect(ctx.imports.save).not.toHaveBeenCalled();
    });

    it('accepts a blank or null value in any field (the row checker decides what it means)', async () => {
        await ctx.post('/auth/accounts/imports', ctx.pm).send({ rows: [{ rowNumber: 2, userId: '', name: null, email: '', teamIds: null }] }).expect(201);
    });

    it('reads a JSON body of up to 5 MB on this route, while every other route keeps the default limit', async () => {
        const big = Array.from({ length: 3000 }, (_, i) => ({ rowNumber: i + 2, userId: `BS${1000 + i}`, notes: 'n'.repeat(300) })); // about 1 MB
        expect(JSON.stringify({ rows: big }).length).toBeGreaterThan(900_000);
        await ctx.post('/auth/accounts/imports', ctx.pm).send({ rows: big }).expect(201);
        expect((ctx.imports.save.mock.calls[0]![1] as unknown as { rows: unknown[] }).rows).toHaveLength(3000);

        // the same body on the preview route is not read as JSON at all, and any other route still refuses a body over 100 KB
        const login = await ctx.post('/auth/login').send({ identifier: 'x', password: 'y'.repeat(200_000) });
        expect(login.status).toBe(413);

        const tooBig = { rows: [{ rowNumber: 2, userId: 'BS1001', notes: 'n'.repeat(USER_IMPORT_MAX_BYTES + 10) }] };
        await ctx.post('/auth/accounts/imports', ctx.pm).send(tooBig).expect(413);
    });

    it('a body that is not JSON is 400 with the generic message', async () => {
        const res = await ctx.post('/auth/accounts/imports', ctx.pm).set('Content-Type', 'application/json').send('{"rows": [').expect(400);
        expect(res.body.message).toBe('The request body is not valid.');
    });

    it('is limited like Add user: too many saves in an hour is 429', async () => {
        const limited = await makeApp({ AUTH_RATE_LIMIT_ACCOUNT_PROVISION_MAX: '2' });
        try {
            await limited.post('/auth/accounts/imports', limited.pm).send({ rows }).expect(201);
            await limited.post('/auth/accounts/imports', limited.pm).send({ rows }).expect(201);
            await limited.post('/auth/accounts/imports', limited.pm).send({ rows }).expect(429);
            // previewing is not counted: the PM can fix the file as often as needed
            await attach(limited.post('/auth/accounts/imports/preview', limited.pm)).expect(200);
        } finally {
            await limited.app.close();
        }
    });
});
