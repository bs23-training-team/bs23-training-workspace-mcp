/**
 * Policy module against a REAL PostgreSQL database (the unit tests use an in-memory stand-in).
 *
 * NOT RUN BY DEFAULT. Same rules as directory-peers.e2e-spec.ts: point it at a throw-away TEST database.
 *
 *   TEST_DATABASE_URL="postgresql://.../bs23_test" E2E_CONFIRM_TEST_DB=yes \
 *     pnpm --filter api test:e2e
 *
 * The database name must contain "test" and E2E_CONFIRM_TEST_DB must be "yes". The migration must be applied.
 * It writes rows only inside its own workspaces and removes them at the end.
 *
 * What it proves that the in-memory stand-in cannot: the partial unique index (one ACTIVE per workspace), the
 * CHECK on published versions, publishes that race each other, and that the PDF bytes survive the bytea column.
 */
import { randomBytes } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import { ConflictException } from '@nestjs/common';
import { PrismaService } from '../../src/prisma/prisma.service.js';
import { DatabasePolicyFileStorage } from '../../src/modules/policy/policy-file-storage.js';
import type { PolicyActor } from '../../src/modules/policy/policy.actor.js';
import { PolicyService } from '../../src/modules/policy/policy.service.js';
import { samplePolicyPdf } from '../support/make-pdf.js';

const url = process.env['TEST_DATABASE_URL'];
const confirmed = process.env['E2E_CONFIRM_TEST_DB'] === 'yes';

if (url) {
  const name = new URL(url).pathname.replace(/^\//, '');
  if (!/test/i.test(name) || !confirmed) {
    throw new Error(
      'Refusing to run: TEST_DATABASE_URL must name a database containing "test" and E2E_CONFIRM_TEST_DB must be "yes".',
    );
  }
}

const suite = url ? describe : describe.skip;

suite('policy against real PostgreSQL', () => {
  const run = randomBytes(3).toString('hex');
  const pmId = `PM9${Math.floor(100000 + Math.random() * 899999)}`;
  let prisma: PrismaService;
  let service: PolicyService;
  let workspaceId: string;
  let otherWorkspaceId: string;
  let actor: PolicyActor;

  const upload = async (a: PolicyActor = actor, name = 'policy.pdf') =>
    service.createDraft(a, { buffer: samplePolicyPdf(), originalname: name });
  const activeIds = async (ws: string) =>
    (await prisma.policyVersion.findMany({ where: { workspaceId: ws, status: 'ACTIVE' }, select: { id: true } })).map((r) => r.id);

  beforeAll(async () => {
    prisma = new PrismaService(new ConfigService({ DATABASE_URL: url }));
    service = new PolicyService(prisma, new DatabasePolicyFileStorage(prisma), { maxFileBytes: 10_000_000, maxPages: 100, parseTimeoutMs: 20_000 });
    workspaceId = (await prisma.workspace.create({ data: { name: `policy e2e ${run}`, slug: `policy-e2e-${run}` } })).id;
    otherWorkspaceId = (await prisma.workspace.create({ data: { name: `policy e2e other ${run}`, slug: `policy-e2e-other-${run}` } })).id;
    await prisma.pm.create({ data: { pmId, workspaceId, name: 'E2E PM', email: `${pmId.toLowerCase()}@policy-e2e.test` } });
    actor = { accountId: pmId, workspaceId, role: 'PM' };
  });

  afterAll(async () => {
    const workspaceIds = [workspaceId, otherWorkspaceId];
    await prisma.policyFile.deleteMany({ where: { workspaceId: { in: workspaceIds } } });
    await prisma.policyVersion.deleteMany({ where: { workspaceId: { in: workspaceIds } } });
    await prisma.pm.deleteMany({ where: { pmId } });
    await prisma.workspace.deleteMany({ where: { id: { in: workspaceIds } } });
    await prisma.$disconnect();
  });

  it('stores the original PDF bytes unchanged and reads them back', async () => {
    const draft = await upload();
    const file = await service.getOriginalFile(actor, draft.id);
    expect(Buffer.compare(file.data, samplePolicyPdf())).toBe(0);
    expect((await prisma.policyFile.findFirstOrThrow({ where: { versionId: draft.id } })).sha256).toHaveLength(64);
  });

  it('list and detail queries never select the PDF bytes', async () => {
    const versions = await service.listVersions(actor);
    expect(versions.length).toBeGreaterThan(0);
    expect(JSON.stringify(versions)).not.toContain('"data"');
  });

  it('after several publishes exactly one version is ACTIVE', async () => {
    for (let i = 0; i < 3; i++) {
      const draft = await upload();
      await service.publishDraft(actor, draft.id);
      expect(await activeIds(workspaceId)).toEqual([draft.id]);
    }
    const statuses = (await service.listVersions(actor)).map((v) => v.status);
    expect(statuses.filter((s) => s === 'ACTIVE')).toHaveLength(1);
  });

  it('publishes that race each other never leave two ACTIVE versions', async () => {
    // The drafts are made one after another: this test is about racing publishes only. Racing uploads have their own test below.
    const drafts: Awaited<ReturnType<typeof upload>>[] = [];
    for (let i = 0; i < 4; i++) drafts.push(await upload());
    const results = await Promise.allSettled(drafts.map((d) => service.publishDraft(actor, d.id)));
    for (const r of results) {
      if (r.status === 'rejected') expect(r.reason).toBeInstanceOf(ConflictException);
    }
    expect(results.some((r) => r.status === 'fulfilled')).toBe(true);
    expect(await activeIds(workspaceId)).toHaveLength(1);
  });

  it('version numbers stay unique when uploads race each other', async () => {
    const drafts = await Promise.allSettled([upload(), upload(), upload()]);
    const numbers = drafts.filter((d) => d.status === 'fulfilled').map((d) => (d as PromiseFulfilledResult<{ version: number }>).value.version);
    expect(new Set(numbers).size).toBe(numbers.length);
    expect(numbers.length).toBeGreaterThan(0);
  });

  it('every upload of a burst succeeds and gets its own version number', async () => {
    // Eight uploads at the same moment: the advisory lock makes them take turns, so none of them meets the unique key.
    const results = await Promise.allSettled(Array.from({ length: 8 }, () => upload()));
    expect(results.filter((r) => r.status === 'rejected')).toEqual([]);
    const numbers = results.map((r) => (r as PromiseFulfilledResult<{ version: number }>).value.version);
    expect(new Set(numbers).size).toBe(8);
    expect(Math.max(...numbers) - Math.min(...numbers)).toBe(7);
  });

  it('activate rolls back to an archived version and keeps exactly one ACTIVE', async () => {
    const archived = (await service.listVersions(actor)).filter((v) => v.status === 'ARCHIVED').at(-1);
    expect(archived).toBeDefined();
    await service.activateVersion(actor, archived!.id);
    expect(await activeIds(workspaceId)).toEqual([archived!.id]);
    const active = await service.getActive(actor);
    expect(active.id).toBe(archived!.id);
  });

  it('the database itself refuses a second ACTIVE row in the same workspace', async () => {
    const [activeId] = await activeIds(workspaceId);
    const active = await prisma.policyVersion.findUniqueOrThrow({ where: { id: activeId! } });
    const draft = await upload();
    await expect(
      prisma.policyVersion.update({ where: { id: draft.id }, data: { status: 'ACTIVE', publishedAt: new Date(), publishedById: pmId } }),
    ).rejects.toThrow();
    expect(await activeIds(workspaceId)).toEqual([active.id]);
  });

  it('the database refuses an ACTIVE or ARCHIVED version that has no publish data', async () => {
    const draft = await upload();
    await expect(prisma.policyVersion.update({ where: { id: draft.id }, data: { status: 'ARCHIVED' } })).rejects.toThrow();
  });

  it('two workspaces can each have one ACTIVE version', async () => {
    const otherPm = `PM9${Math.floor(100000 + Math.random() * 899999)}`;
    await prisma.pm.create({ data: { pmId: otherPm, workspaceId: otherWorkspaceId, name: 'Other', email: `${otherPm.toLowerCase()}@policy-e2e.test` } });
    const other: PolicyActor = { accountId: otherPm, workspaceId: otherWorkspaceId, role: 'PM' };
    const draft = await upload(other);
    expect(draft.version).toBe(1);
    await service.publishDraft(other, draft.id);
    expect(await activeIds(otherWorkspaceId)).toEqual([draft.id]);
    expect(await activeIds(workspaceId)).toHaveLength(1);
    await prisma.policyFile.deleteMany({ where: { workspaceId: otherWorkspaceId } });
    await prisma.policyVersion.deleteMany({ where: { workspaceId: otherWorkspaceId } });
    await prisma.pm.deleteMany({ where: { pmId: otherPm } });
  });
});
