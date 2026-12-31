/**
 * Directory peer list (GET /directory/peers) against a REAL PostgreSQL database (the unit tests use a mocked Prisma).
 *
 * NOT RUN BY DEFAULT. Same rules as directory-list.e2e-spec.ts: point it at a throw-away TEST database.
 * It writes rows only inside its own workspaces and removes them at the end.
 *
 *   TEST_DATABASE_URL="postgresql://.../bs23_test" E2E_CONFIRM_TEST_DB=yes \
 *     pnpm --filter api test:e2e
 *
 * The database name must contain "test" and E2E_CONFIRM_TEST_DB must be "yes".
 * Never point this at the shared / central database. The migration must already be applied.
 *
 * What it proves that a mocked Prisma cannot: the active users of the workspace with the same type (`resource`) as
 * the caller are listed (another team or PM group included), and the caller, other types, archived users and another
 * workspace's users are not.
 */

import { randomBytes } from 'node:crypto';

import { NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import { PrismaService } from '../../src/prisma/prisma.service.js';
import { PeersService } from '../../src/modules/directory/peers.service.js';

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

suite('directory peer list against real PostgreSQL', () => {
  const run = randomBytes(3).toString('hex');
  const pmAId = `PM9${Math.floor(100000 + Math.random() * 899999)}`;
  const pmBId = `PM9${Math.floor(100000 + Math.random() * 899999)}`;
  const otherPmId = `PM9${Math.floor(100000 + Math.random() * 899999)}`;
  const base = Math.floor(100000 + Math.random() * 800000);
  const id = (n: number) => `BS239${base + n}`;

  let prisma: PrismaService;
  let service: PeersService;
  let workspaceId: string;
  let otherWorkspaceId: string;

  const newUser = (userId: string, name: string, ws: string, pmId: string, extra: Record<string, unknown> = {}) =>
    prisma.user.create({
      data: {
        userId,
        workspaceId: ws,
        name,
        email: `${userId.toLowerCase()}-${run}@example.test`,
        emailVerified: true,
        resource: 'TRAINEE',
        pmId,
        position: 'BACKEND',
        attendanceMode: 'ONLINE',
        onboardDate: new Date('2026-01-01T00:00:00Z'),
        ...extra,
      },
    });

  const newPm = (pmId: string, ws: string, label: string) =>
    prisma.pm.create({
      data: { pmId, workspaceId: ws, name: label, email: `e2e-peers-${label}-${run}@example.test`, emailVerified: true },
    });

  beforeAll(async () => {
    const config = new ConfigService({ DATABASE_URL: url });
    prisma = new PrismaService(config);
    service = new PeersService(prisma);

    const ws = await prisma.workspace.create({ data: { name: `e2e peers ${run}`, slug: `e2e-peers-${run}` } });
    const other = await prisma.workspace.create({
      data: { name: `e2e peers other ${run}`, slug: `e2e-peers-other-${run}` },
    });
    workspaceId = ws.id;
    otherWorkspaceId = other.id;

    await newPm(pmAId, workspaceId, 'a');
    await newPm(pmBId, workspaceId, 'b');
    await newPm(otherPmId, otherWorkspaceId, 'other');

    // The caller is a TRAINEE. Two more TRAINEEs (same PM group, other PM group) must be listed.
    await newUser(id(1), 'Caller One', workspaceId, pmAId);
    await newUser(id(2), 'Same Type Same Group', workspaceId, pmAId);
    await newUser(id(3), 'Same Type Other Group', workspaceId, pmBId);
    await newUser(id(4), 'Archived Same Type', workspaceId, pmAId, { archivedAt: new Date('2026-02-01T00:00:00Z') });
    await newUser(id(5), 'Other Workspace', otherWorkspaceId, otherPmId);
    // Other types, even in the caller's own PM group, must not be listed.
    await newUser(id(6), 'Other Type SBU', workspaceId, pmAId, { resource: 'SBU' });
    await newUser(id(7), 'Other Type Central RND', workspaceId, pmBId, { resource: 'CENTRAL_RND' });
    await newUser(id(8), 'Other Type Attachment', workspaceId, pmAId, { resource: 'INDUSTRIAL_ATTACHMENT' });
  }, 60_000);

  afterAll(async () => {
    for (const wsId of [workspaceId, otherWorkspaceId].filter(Boolean)) {
      await prisma.user.deleteMany({ where: { workspaceId: wsId } });
      await prisma.pm.deleteMany({ where: { workspaceId: wsId } });
      await prisma.workspace.delete({ where: { id: wsId } });
    }
    await prisma.$disconnect();
  });

  const caller = () => ({ userId: id(1), workspaceId });

  it('lists the users of the same type in the workspace, whatever their team or PM group', async () => {
    const { items } = await service.listPeers(caller(), {});
    expect(items.map((u) => u.userId)).toEqual([id(2), id(3)]);
  });

  it('does not list another type, even in the same PM group', async () => {
    const ids = (await service.listPeers(caller(), {})).items.map((u) => u.userId);
    expect(ids).not.toContain(id(6));
    expect(ids).not.toContain(id(7));
    expect(ids).not.toContain(id(8));
  });

  it('gives an SBU caller only the SBUs', async () => {
    const { items } = await service.listPeers({ userId: id(6), workspaceId }, {});
    expect(items).toEqual([]); // the only other users are TRAINEE, CENTRAL_RND and INDUSTRIAL_ATTACHMENT
  });

  it('leaves out the caller, archived users and users of another workspace', async () => {
    const { items } = await service.listPeers(caller(), {});
    const ids = items.map((u) => u.userId);
    expect(ids).not.toContain(id(1));
    expect(ids).not.toContain(id(4));
    expect(ids).not.toContain(id(5));
  });

  it('returns only userId and name', async () => {
    const { items } = await service.listPeers(caller(), {});
    expect(items[0]).toEqual({ userId: id(2), name: 'Same Type Same Group' });
    for (const item of items) expect(Object.keys(item).sort()).toEqual(['name', 'userId']);
  });

  it('pages by User ID with a cursor', async () => {
    const first = await service.listPeers(caller(), { limit: 1 });
    expect(first.items.map((u) => u.userId)).toEqual([id(2)]);
    expect(first.nextCursor).toBe(id(2));

    const second = await service.listPeers(caller(), { limit: 1, cursor: first.nextCursor ?? undefined });
    expect(second.items.map((u) => u.userId)).toEqual([id(3)]);
    expect(second.nextCursor).toBeNull();
  });

  it('says "not found" for an archived caller', async () => {
    await expect(service.listPeers({ userId: id(4), workspaceId }, {})).rejects.toBeInstanceOf(NotFoundException);
  });
});
