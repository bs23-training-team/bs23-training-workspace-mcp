/**
 * Route-level tests: real HTTP requests (supertest) through the REAL PolicyController, the REAL JwtAuthGuard /
 * RolesGuard, real multer and the REAL PolicyService, on an in-memory database (test/support/policy-fake-prisma.ts).
 * The partial unique index and the transaction rules are checked on real PostgreSQL in test/policy.e2e-spec.ts.
 */
import 'reflect-metadata';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { MulterModule } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { PrismaService } from '../../../../src/prisma/prisma.service.js';
import { IdentityService } from '../../../../src/modules/identity/identity.service.js';
import type { MailService } from '../../../../src/modules/identity/mail.service.js';
import { ROLES_KEY } from '../../../../src/modules/identity/decorators/access.decorators.js';
import { JwtAuthGuard } from '../../../../src/modules/identity/guards/jwt-auth.guard.js';
import { RolesGuard } from '../../../../src/modules/identity/guards/roles.guard.js';
import { PolicyController } from '../../../../src/modules/policy/policy.controller.js';
import { DatabasePolicyFileStorage, POLICY_FILE_STORAGE } from '../../../../src/modules/policy/policy-file-storage.js';
import { POLICY_LIMITS, type PolicyLimits } from '../../../../src/modules/policy/policy.config.js';
import { PolicyService } from '../../../../src/modules/policy/policy.service.js';
import { PolicyFakePrisma } from '../../../support/policy-fake-prisma.js';
import { makePdf, samplePolicyPdf } from '../../../support/make-pdf.js';
import { configureApp } from '../../../../src/config/configure-app.js';

const PASSWORD = 'Passw0rd!x1';
const MAX_BYTES = 20_000;
const limits: PolicyLimits = { maxFileBytes: MAX_BYTES, maxPages: 100, parseTimeoutMs: 20_000 };

async function makeApp() {
  const db = new PolicyFakePrisma();
  const jwt = new JwtService();
  const config = new ConfigService({ JWT_ACCESS_SECRET: 'a'.repeat(40), JWT_REFRESH_SECRET: 'r'.repeat(40), WEB_APP_URL: 'http://localhost:3000' });
  const identity = new IdentityService(db as unknown as PrismaService, jwt, config, { send: vi.fn() } as unknown as MailService);
  const hash = await identity.hashPassword(PASSWORD);

  const workspace = db.addWorkspace();
  db.addPm(hash, { workspaceId: workspace.id });
  db.addUser(hash, { workspaceId: workspace.id });
  const otherWorkspace = db.addWorkspace({ slug: 'other' });
  db.addPm(hash, { workspaceId: otherWorkspace.id, pmId: 'PM777', email: 'pm777@bs23.test' });

  const moduleRef = await Test.createTestingModule({
    imports: [MulterModule.register({ limits: { fileSize: MAX_BYTES, files: 1, fields: 5, parts: 6 } })],
    controllers: [PolicyController],
    providers: [
      PolicyService,
      { provide: POLICY_FILE_STORAGE, useClass: DatabasePolicyFileStorage },
      { provide: POLICY_LIMITS, useValue: limits },
      { provide: PrismaService, useValue: db },
      { provide: JwtService, useValue: jwt },
      { provide: ConfigService, useValue: config },
      JwtAuthGuard,
      RolesGuard,
    ],
  }).compile();
  const app: INestApplication = moduleRef.createNestApplication();
  configureApp(app);
  await app.init();

  const token = async (identifier: string) => (await identity.login({ identifier, password: PASSWORD }, 'test')).accessToken;
  const [pm, user, otherPm] = [await token('PM001@bs23.test'), await token('BS23001'), await token('pm777@bs23.test')];
  const http = request(app.getHttpServer());
  const as = (who: string | undefined) => (req: request.Test) => (who ? req.set('Authorization', `Bearer ${who}`) : req);
  const upload = (who: string | undefined, file: Buffer, name = 'policy.pdf', type = 'application/pdf') =>
    as(who)(http.post('/policy/drafts')).attach('file', file, { filename: name, contentType: type });
  return { app, db, http, as, upload, pm, user, otherPm, workspace };
}

describe('policy routes', () => {
  let ctx: Awaited<ReturnType<typeof makeApp>>;
  beforeEach(async () => {
    ctx = await makeApp();
  });
  afterEach(async () => {
    await ctx.app.close();
  });

  const ID = '11111111-1111-4111-8111-111111111111';
  const pmRoutes: Array<['get' | 'post' | 'patch', string]> = [
    ['post', '/policy/drafts'],
    ['get', `/policy/drafts/${ID}`],
    ['patch', `/policy/drafts/${ID}`],
    ['post', `/policy/drafts/${ID}/publish`],
    ['get', '/policy/versions'],
    ['post', `/policy/versions/${ID}/activate`],
    ['get', `/policy/versions/${ID}/file`],
  ];

  it('every route names its role (RolesGuard allows a route that has none)', () => {
    const proto = PolicyController.prototype as unknown as Record<string, unknown>;
    const handlers = Object.getOwnPropertyNames(proto).filter((n) => n !== 'constructor');
    expect(handlers.length).toBe(8);
    for (const name of handlers) {
      expect(Reflect.getMetadata(ROLES_KEY, proto[name] as object), name).toBeTruthy();
    }
  });

  it.each([...pmRoutes, ['get', '/policy'] as ['get', string]])('anonymous gets 401 on %s %s', async (method, path) => {
    expect((await ctx.http[method](path)).status).toBe(401);
  });

  it.each(pmRoutes)('a USER gets 403 on %s %s', async (method, path) => {
    expect((await ctx.as(ctx.user)(ctx.http[method](path))).status).toBe(403);
  });

  it('a USER cannot upload even a valid PDF, and nothing is stored', async () => {
    expect((await ctx.upload(ctx.user, samplePolicyPdf())).status).toBe(403);
    expect(ctx.db.versions).toHaveLength(0);
  });

  describe('upload checks', () => {
    it('rejects a text file that only claims to be a PDF (name and MIME type are not trusted)', async () => {
      const res = await ctx.upload(ctx.pm, Buffer.from('hello, I am plain text pretending to be a pdf'), 'policy.pdf', 'application/pdf');
      expect(res.status).toBe(415);
      expect(res.body.code).toBe('NOT_A_PDF');
      expect(ctx.db.versions).toHaveLength(0);
    });

    it('accepts a real PDF even when the client calls it .txt / octet-stream', async () => {
      expect((await ctx.upload(ctx.pm, samplePolicyPdf(), 'notes.txt', 'application/octet-stream')).status).toBe(201);
    });

    it('rejects a file over the size limit with 413', async () => {
      const big = Buffer.concat([samplePolicyPdf(), Buffer.alloc(MAX_BYTES + 10, 0x20)]);
      const res = await ctx.upload(ctx.pm, big);
      expect(res.status).toBe(413);
      expect(ctx.db.versions).toHaveLength(0);
    });

    it('rejects a scanned PDF with no text layer', async () => {
      const res = await ctx.upload(ctx.pm, makePdf([[], []]));
      expect(res.status).toBe(422);
      expect(res.body.code).toBe('NO_TEXT_LAYER');
      expect(ctx.db.versions).toHaveLength(0);
    });

    it('rejects a damaged PDF', async () => {
      const res = await ctx.upload(ctx.pm, Buffer.from('%PDF-1.4\nnot really a pdf\n%%EOF'));
      expect(res.status).toBe(422);
      expect(res.body.code).toBe('CORRUPT');
    });

    it('rejects a request without a file', async () => {
      const res = await ctx.as(ctx.pm)(ctx.http.post('/policy/drafts')).field('title', 'x');
      expect(res.status).toBe(400);
      expect(res.body.code).toBe('MISSING_FILE');
    });

    it('stores the sanitised display name and always application/pdf, never a path', async () => {
      const res = await ctx.upload(ctx.pm, samplePolicyPdf(), '..\\..\\etc\\passwd.pdf', 'text/html');
      expect(res.status).toBe(201);
      expect(res.body.originalFileName).toBe('passwd.pdf');
      expect(ctx.db.versions[0]?.['mimeType']).toBe('application/pdf');
    });

    it('removes the draft when the original PDF cannot be stored', async () => {
      ctx.db.failFilePut = true;
      expect((await ctx.upload(ctx.pm, samplePolicyPdf())).status).toBe(500);
      expect(ctx.db.versions).toHaveLength(0);
    });

    it('answers 409 with a code, not 500, when the version number still collides after the retries', async () => {
      const original = ctx.db.policyVersion.create;
      let tries = 0;
      ctx.db.policyVersion.create = async () => {
        tries += 1;
        throw Object.assign(new Error('Unique constraint failed'), { code: 'P2002' });
      };
      const res = await ctx.upload(ctx.pm, samplePolicyPdf());
      ctx.db.policyVersion.create = original;
      expect(res.status).toBe(409);
      expect(res.body).toMatchObject({ code: 'UPLOAD_CONFLICT' });
      expect(String(res.body.message)).toContain('Upload the file again');
      expect(tries).toBe(3);
      expect(ctx.db.versions).toHaveLength(0);
    });

    it('takes the per-workspace upload lock before it reads the highest version number', async () => {
      const order: string[] = [];
      const execute = ctx.db.$executeRaw.bind(ctx.db);
      const aggregate = ctx.db.policyVersion.aggregate.bind(ctx.db.policyVersion);
      ctx.db.$executeRaw = (async (...args: unknown[]) => {
        order.push('lock');
        return (execute as (...a: unknown[]) => Promise<number>)(...args);
      }) as typeof ctx.db.$executeRaw;
      ctx.db.policyVersion.aggregate = async (args: { where: Record<string, unknown> }) => {
        order.push('read');
        return aggregate(args);
      };
      expect((await ctx.upload(ctx.pm, samplePolicyPdf())).status).toBe(201);
      expect(order).toEqual(['lock', 'read']);
    });
  });

  describe('draft, publish, history, rollback', () => {
    const publishNew = async (who = ctx?.pm) => {
      const draft = await ctx.upload(who, samplePolicyPdf());
      expect(draft.status).toBe(201);
      const published = await ctx.as(who)(ctx.http.post(`/policy/drafts/${draft.body.id}/publish`));
      expect(published.status).toBe(200);
      return { draft: draft.body, published: published.body };
    };

    it('upload creates a DRAFT with the extracted sections; the PM can read and edit it', async () => {
      const created = await ctx.upload(ctx.pm, samplePolicyPdf(), 'Acme Policy.pdf');
      expect(created.status).toBe(201);
      expect(created.body).toMatchObject({ version: 1, status: 'DRAFT', title: 'Acme Training Policy', pageCount: 3, uploadedById: 'PM001' });
      expect(created.body.content.sections.map((s: { heading: string }) => s.heading)).toEqual(['1. Purpose', '2. Conduct', '3. Contact']);

      const read = await ctx.as(ctx.pm)(ctx.http.get(`/policy/drafts/${created.body.id}`));
      expect(read.body.content).toEqual(created.body.content);

      const content = { ...created.body.content, sections: created.body.content.sections.slice(1) };
      const edited = await ctx.as(ctx.pm)(ctx.http.patch(`/policy/drafts/${created.body.id}`)).send({ title: 'Renamed', content });
      expect(edited.status).toBe(200);
      expect(edited.body.title).toBe('Renamed');
      expect(edited.body.content.sections).toHaveLength(2);
    });

    it('rejects invalid edits and unknown fields', async () => {
      const { body } = await ctx.upload(ctx.pm, samplePolicyPdf());
      const patch = (b: object) => ctx.as(ctx.pm)(ctx.http.patch(`/policy/drafts/${body.id}`)).send(b);
      expect((await patch({ content: { schemaVersion: 1, sections: [{ id: 'a', blocks: [{ type: 'html', text: '<b>' }] }] } })).status).toBe(400);
      expect((await patch({ content: { schemaVersion: 1, sections: [] } })).status).toBe(400);
      expect((await patch({ status: 'ACTIVE' })).status).toBe(400);
      expect((await patch({ title: '' })).status).toBe(400);
      expect((await ctx.as(ctx.pm)(ctx.http.get('/policy/drafts/not-a-uuid'))).status).toBe(400);
      expect(ctx.db.versions[0]?.['status']).toBe('DRAFT');
    });

    it('GET /policy is 404 POLICY_NOT_PUBLISHED before the first publish, then every signed-in user reads the ACTIVE one', async () => {
      const empty = await ctx.as(ctx.user)(ctx.http.get('/policy'));
      expect(empty.status).toBe(404);
      expect(empty.body.code).toBe('POLICY_NOT_PUBLISHED');

      const { draft } = await publishNew();
      for (const who of [ctx.user, ctx.pm]) {
        const res = await ctx.as(who)(ctx.http.get('/policy'));
        expect(res.status).toBe(200);
        expect(res.body).toMatchObject({ id: draft.id, version: 1, title: 'Acme Training Policy' });
        expect(res.body.content.sections).toHaveLength(3);
        expect(res.body).not.toHaveProperty('originalFileName');
      }
    });

    it('a draft is not visible to users until it is published', async () => {
      await publishNew();
      await ctx.upload(ctx.pm, samplePolicyPdf(), 'v2.pdf');
      const res = await ctx.as(ctx.user)(ctx.http.get('/policy'));
      expect(res.body.version).toBe(1);
    });

    it('after several publishes exactly one version is ACTIVE and the older ones are ARCHIVED', async () => {
      for (let i = 0; i < 4; i++) await publishNew();
      const list = await ctx.as(ctx.pm)(ctx.http.get('/policy/versions'));
      expect(list.body.map((v: { version: number; status: string }) => [v.version, v.status])).toEqual([
        [4, 'ACTIVE'],
        [3, 'ARCHIVED'],
        [2, 'ARCHIVED'],
        [1, 'ARCHIVED'],
      ]);
      expect(ctx.db.activeCount(ctx.workspace.id)).toBe(1);
      expect(list.body[0]).not.toHaveProperty('content');
    });

    it('a published version cannot be published or edited again', async () => {
      const { draft } = await publishNew();
      expect((await ctx.as(ctx.pm)(ctx.http.post(`/policy/drafts/${draft.id}/publish`))).status).toBe(409);
      expect((await ctx.as(ctx.pm)(ctx.http.patch(`/policy/drafts/${draft.id}`)).send({ title: 'x' })).status).toBe(409);
      expect((await ctx.as(ctx.pm)(ctx.http.get(`/policy/drafts/${draft.id}`))).status).toBe(404);
    });

    it('activate rolls back to an archived version, and exactly one stays ACTIVE', async () => {
      const first = await publishNew();
      await publishNew();
      const res = await ctx.as(ctx.pm)(ctx.http.post(`/policy/versions/${first.draft.id}/activate`));
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ version: 1, status: 'ACTIVE' });
      expect(ctx.db.activeCount(ctx.workspace.id)).toBe(1);
      expect((await ctx.as(ctx.user)(ctx.http.get('/policy'))).body.version).toBe(1);
      // the one that is ACTIVE now cannot be activated again; a draft cannot be activated at all
      expect((await ctx.as(ctx.pm)(ctx.http.post(`/policy/versions/${first.draft.id}/activate`))).status).toBe(409);
      const draft = await ctx.upload(ctx.pm, samplePolicyPdf());
      expect((await ctx.as(ctx.pm)(ctx.http.post(`/policy/versions/${draft.body.id}/activate`))).status).toBe(409);
    });

    it('publish is all or nothing: if it fails half way, the old version stays ACTIVE and the draft stays a DRAFT', async () => {
      const first = await publishNew();
      const draft = await ctx.upload(ctx.pm, samplePolicyPdf());
      const real = ctx.db.policyVersion.updateMany;
      let calls = 0;
      ctx.db.policyVersion.updateMany = async (args) => {
        // the first call archives the old version; fail on the second (the promotion)
        if (++calls === 2) throw new Error('database went away');
        return real(args);
      };
      const res = await ctx.as(ctx.pm)(ctx.http.post(`/policy/drafts/${draft.body.id}/publish`));
      expect(res.status).toBe(500);
      ctx.db.policyVersion.updateMany = real;
      expect(ctx.db.versions.find((v) => v['id'] === first.draft.id)?.['status']).toBe('ACTIVE');
      expect(ctx.db.versions.find((v) => v['id'] === draft.body.id)?.['status']).toBe('DRAFT');
      expect(ctx.db.activeCount(ctx.workspace.id)).toBe(1);
    });

    it('activate is all or nothing too', async () => {
      const first = await publishNew();
      await publishNew();
      const real = ctx.db.policyVersion.updateMany;
      let calls = 0;
      ctx.db.policyVersion.updateMany = async (args) => {
        if (++calls === 2) throw new Error('database went away');
        return real(args);
      };
      expect((await ctx.as(ctx.pm)(ctx.http.post(`/policy/versions/${first.draft.id}/activate`))).status).toBe(500);
      ctx.db.policyVersion.updateMany = real;
      expect(ctx.db.activeCount(ctx.workspace.id)).toBe(1);
      expect((await ctx.as(ctx.user)(ctx.http.get('/policy'))).body.version).toBe(2);
    });

    it('a second ACTIVE row is refused by the database rule, so a racing publish becomes 409, not two ACTIVE', async () => {
      const first = await publishNew();
      const draft = await ctx.upload(ctx.pm, samplePolicyPdf());
      // Simulate the race: the archive step sees nothing to archive (the other request has not committed yet).
      const real = ctx.db.policyVersion.updateMany;
      ctx.db.policyVersion.updateMany = async (args) =>
        (args.data as { status?: string }).status === 'ARCHIVED' ? { count: 0 } : real(args);
      const res = await ctx.as(ctx.pm)(ctx.http.post(`/policy/drafts/${draft.body.id}/publish`));
      ctx.db.policyVersion.updateMany = real;
      expect(res.status).toBe(409);
      expect(res.body.code).toBe('PUBLISH_CONFLICT');
      expect(ctx.db.activeCount(ctx.workspace.id)).toBe(1);
      expect(ctx.db.versions.find((v) => v['id'] === first.draft.id)?.['status']).toBe('ACTIVE');
    });

    it('downloads the original PDF (PM only) with safe headers', async () => {
      const original = samplePolicyPdf();
      const { body } = await ctx.upload(ctx.pm, original, 'Acme "Policy".pdf');
      const res = await ctx.as(ctx.pm)(ctx.http.get(`/policy/versions/${body.id}/file`)).buffer(true).parse((r, cb) => {
        const chunks: Buffer[] = [];
        r.on('data', (c: Buffer) => chunks.push(c));
        r.on('end', () => cb(null, Buffer.concat(chunks)));
      });
      expect(res.status).toBe(200);
      expect(res.headers['content-type']).toBe('application/pdf');
      expect(res.headers['x-content-type-options']).toBe('nosniff');
      expect(res.headers['content-disposition']).toMatch(/^attachment; filename="Acme _Policy_\.pdf"/);
      expect(Buffer.compare(res.body as Buffer, original)).toBe(0);
    });

    it('another workspace sees nothing: not the draft, not the file, not the history', async () => {
      const { draft } = await publishNew();
      const other = ctx.as(ctx.otherPm);
      expect((await other(ctx.http.get(`/policy/drafts/${draft.id}`))).status).toBe(404);
      expect((await other(ctx.http.post(`/policy/drafts/${draft.id}/publish`))).status).toBe(404);
      expect((await other(ctx.http.post(`/policy/versions/${draft.id}/activate`))).status).toBe(404);
      expect((await other(ctx.http.get(`/policy/versions/${draft.id}/file`))).status).toBe(404);
      expect((await other(ctx.http.get('/policy/versions'))).body).toEqual([]);
      expect((await other(ctx.http.get('/policy'))).status).toBe(404);
    });

    it('version numbers are per workspace and never reused', async () => {
      await publishNew();
      const other = await ctx.upload(ctx.otherPm, samplePolicyPdf());
      expect(other.body.version).toBe(1);
      const second = await ctx.upload(ctx.pm, samplePolicyPdf());
      expect(second.body.version).toBe(2);
    });
  });
});
