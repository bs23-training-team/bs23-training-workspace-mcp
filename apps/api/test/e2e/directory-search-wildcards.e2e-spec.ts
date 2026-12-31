/**
 * Directory search text against a REAL PostgreSQL database: "%" and "_" must be ordinary characters, not SQL wildcards
 * (the header search and the All Users "q" box).
 *
 * NOT RUN BY DEFAULT. Same rules as directory-list.e2e-spec.ts: point it at a throw-away TEST database.
 * It writes rows only inside its own workspace and removes them at the end.
 *
 *   TEST_DATABASE_URL="postgresql://.../bs23_test" E2E_CONFIRM_TEST_DB=yes \
 *     pnpm --filter api test:e2e
 *
 * The database name must contain "test" and E2E_CONFIRM_TEST_DB must be "yes".
 * Never point this at the shared / central database. The migration must already be applied.
 *
 * What it proves that a mocked Prisma cannot: searching for "%" finds only a name that really contains a "%",
 * "_" finds only a name that really contains "_", and "S_nid" does not match "Sanid".
 */

import { randomBytes } from 'node:crypto';

import { ConfigService } from '@nestjs/config';

import { PrismaService } from '../../src/prisma/prisma.service.js';
import { DirectoryService } from '../../src/modules/directory/directory.service.js';
import { SearchService } from '../../src/modules/directory/search.service.js';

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

suite('directory search text: "%" and "_" are ordinary characters (real PostgreSQL)', () => {
  const run = randomBytes(3).toString('hex');
  const pmId = `PM9${Math.floor(100000 + Math.random() * 899999)}`;
  const base = Math.floor(100000 + Math.random() * 800000);
  const id = (n: number) => `BS239${base + n}`;

  let prisma: PrismaService;
  let list: DirectoryService;
  let search: SearchService;
  let workspaceId: string;
  let actor: { pmId: string; workspaceId: string };

  const newUser = (userId: string, name: string) =>
    prisma.user.create({
      data: {
        userId,
        workspaceId,
        name,
        email: `${userId.toLowerCase()}-${run}@example.test`,
        emailVerified: true,
        resource: 'TRAINEE',
        pmId,
        position: 'BACKEND',
        attendanceMode: 'ONLINE',
        onboardDate: new Date('2026-01-01T00:00:00Z'),
      },
    });

  beforeAll(async () => {
    const config = new ConfigService({ DATABASE_URL: url });
    prisma = new PrismaService(config);
    list = new DirectoryService(prisma);
    search = new SearchService(prisma);

    const ws = await prisma.workspace.create({ data: { name: `e2e wildcards ${run}`, slug: `e2e-wildcards-${run}` } });
    workspaceId = ws.id;
    await prisma.pm.create({
      data: { pmId, workspaceId, name: 'PM', email: `e2e-wildcards-${run}@example.test`, emailVerified: true },
    });
    actor = { pmId, workspaceId };

    await newUser(id(1), 'Sanid');
    await newUser(id(2), 'Sonid');
    await newUser(id(3), 'Full 100% Done');
    await newUser(id(4), 'my_name');
  }, 60_000);

  afterAll(async () => {
    await prisma.user.deleteMany({ where: { workspaceId } });
    await prisma.pm.deleteMany({ where: { workspaceId } });
    await prisma.workspace.delete({ where: { id: workspaceId } });
    await prisma.$disconnect();
  });

  const listIds = async (q: string) => (await list.listUsers(actor, { q })).items.map((u) => u.userId);
  const searchIds = async (q: string) => (await search.searchUsers(actor, q)).items.map((u) => u.userId);

  it('"%" finds only the name that really contains a percent sign', async () => {
    expect(await listIds('%')).toEqual([id(3)]);
    expect(await searchIds('%')).toEqual([id(3)]);
  });

  it('"_" finds only the name that really contains an underscore', async () => {
    expect(await listIds('_')).toEqual([id(4)]);
    expect(await searchIds('_')).toEqual([id(4)]);
  });

  it('"S_nid" does not match "Sanid" or "Sonid" ("_" is not "any one character")', async () => {
    expect(await listIds('S_nid')).toEqual([]);
    expect(await searchIds('S_nid')).toEqual([]);
  });

  it('"S%d" does not match "Sanid" ("%" is not "anything")', async () => {
    expect(await listIds('S%d')).toEqual([]);
    expect(await searchIds('S%d')).toEqual([]);
  });

  it('an ordinary text still works (case does not matter)', async () => {
    expect(await listIds('sanid')).toEqual([id(1)]);
    expect(await searchIds('SONID')).toEqual([id(2)]);
  });
});
