/**
 * Who may manage a user or a team (directory) against a REAL PostgreSQL database.
 *
 * Rule: every PM can view AND manage every user and every team of THEIR OWN workspace; a PM of another workspace
 * can see and change nothing there. The unit tests use a mocked Prisma, so this file proves the workspace filter in
 * the real SQL.
 *
 * NOT RUN BY DEFAULT. Same rules as identity.e2e-spec.ts: point it at a throw-away TEST database.
 *
 *   TEST_DATABASE_URL="postgresql://.../bs23_test" E2E_CONFIRM_TEST_DB=yes \
 *     pnpm --filter api test:e2e
 *
 * It writes rows only inside its own two workspaces and removes them at the end.
 */

import { randomBytes } from 'node:crypto';

import { NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import { PrismaService } from '../../src/prisma/prisma.service.js';
import { FeedbackService } from '../../src/modules/directory/feedback.service.js';
import { TeamsService } from '../../src/modules/directory/teams.service.js';
import { UserActivateService } from '../../src/modules/directory/user-activate.service.js';
import { UserArchiveService } from '../../src/modules/directory/user-archive.service.js';
import { UserEditService } from '../../src/modules/directory/user-edit.service.js';
import { UserProfileService } from '../../src/modules/directory/user-profile.service.js';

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

suite('directory: any PM manages every user and team of the workspace (real PostgreSQL)', () => {
  const run = randomBytes(3).toString('hex');
  const rnd = () => Math.floor(100000 + Math.random() * 899999);
  const pmA = `PM9${rnd()}`; // created the users and the team
  const pmB = `PM9${rnd()}`; // a second PM of the SAME workspace
  const pmOther = `PM9${rnd()}`; // a PM of ANOTHER workspace
  const base = rnd();
  const userId = `BS239${base}1`;
  const userId2 = `BS239${base}2`;
  const userId3 = `BS239${base}3`;

  let prisma: PrismaService;
  let edit: UserEditService;
  let archive: UserArchiveService;
  let activate: UserActivateService;
  let feedback: FeedbackService;
  let teams: TeamsService;
  let workspaceId: string;
  let otherWorkspaceId: string;
  let teamId: string;
  let team2Id: string;
  let actorB: { pmId: string; workspaceId: string };
  let actorOther: { pmId: string; workspaceId: string };

  const newPm = (id: string, ws: string, tag: string) =>
    prisma.pm.create({ data: { pmId: id, workspaceId: ws, name: `PM ${tag}`, email: `e2e-manage-${tag}-${run}@example.test`, emailVerified: true } });

  const newUser = (id: string, ws: string, createdBy: string, extra: Record<string, unknown> = {}) =>
    prisma.user.create({
      data: {
        userId: id,
        workspaceId: ws,
        name: `User ${id}`,
        email: `${id.toLowerCase()}-${run}@example.test`,
        emailVerified: true,
        resource: 'TRAINEE',
        pmId: createdBy,
        position: 'BACKEND',
        attendanceMode: 'ONLINE',
        onboardDate: new Date('2026-01-01T00:00:00Z'),
        departureDate: new Date('2099-01-01T00:00:00Z'),
        ...extra,
      },
    });

  const editInput = (over: Record<string, unknown> = {}) => ({
    name: 'Renamed By Other PM',
    email: `renamed-${run}@example.test`,
    position: 'BACKEND' as const,
    resource: 'TRAINEE' as const,
    attendanceMode: 'ONLINE' as const,
    onboardDate: '2026-01-01',
    departureDate: '2099-01-01',
    teamIds: [teamId],
    ...over,
  });

  beforeAll(async () => {
    prisma = new PrismaService(new ConfigService({ DATABASE_URL: url }));
    const profiles = new UserProfileService(prisma);
    edit = new UserEditService(prisma, profiles);
    archive = new UserArchiveService(prisma, profiles);
    activate = new UserActivateService(prisma, profiles);
    feedback = new FeedbackService(prisma);
    teams = new TeamsService(prisma);

    workspaceId = (await prisma.workspace.create({ data: { name: `e2e manage ${run}`, slug: `e2e-manage-${run}` } })).id;
    otherWorkspaceId = (await prisma.workspace.create({ data: { name: `e2e manage other ${run}`, slug: `e2e-manage-other-${run}` } })).id;
    actorB = { pmId: pmB, workspaceId };
    actorOther = { pmId: pmOther, workspaceId: otherWorkspaceId };

    await newPm(pmA, workspaceId, 'a');
    await newPm(pmB, workspaceId, 'b');
    await newPm(pmOther, otherWorkspaceId, 'other');

    // Created by PM A: PM B must still be able to manage all of it.
    await newUser(userId, workspaceId, pmA);
    await newUser(userId2, workspaceId, pmA);
    await newUser(userId3, workspaceId, pmA);
    teamId = (await prisma.team.create({ data: { workspaceId, name: `Team A ${run}`, pmId: pmA } })).id;
    team2Id = (await prisma.team.create({ data: { workspaceId, name: `Team A2 ${run}`, pmId: pmA } })).id;
    await prisma.membership.create({ data: { workspaceId, teamId, userId } });
  }, 60_000);

  afterAll(async () => {
    for (const ws of [workspaceId, otherWorkspaceId].filter(Boolean)) {
      await prisma.feedbackVersion.deleteMany({ where: { workspaceId: ws } });
      await prisma.membership.deleteMany({ where: { workspaceId: ws } });
      await prisma.team.deleteMany({ where: { workspaceId: ws } });
      await prisma.user.deleteMany({ where: { workspaceId: ws } });
      await prisma.pm.deleteMany({ where: { workspaceId: ws } });
      await prisma.workspace.delete({ where: { id: ws } });
    }
    await prisma.$disconnect();
  });

  it('PM B edits a user created by PM A, and pmId stays "the PM who created the user"', async () => {
    const profile = await edit.updateUser(actorB, userId, editInput());
    expect(profile.name).toBe('Renamed By Other PM');
    expect(profile.managedByYou).toBe(true);
    const row = await prisma.user.findUniqueOrThrow({ where: { userId }, select: { pmId: true, name: true } });
    expect(row).toEqual({ pmId: pmA, name: 'Renamed By Other PM' });
  });

  it('PM B writes feedback for a user created by PM A', async () => {
    const saved = await feedback.saveFeedback(actorB, userId, 'Feedback from the second PM.');
    expect(saved.authorId).toBe(pmB);
    expect(await prisma.feedbackVersion.count({ where: { userId, authorId: pmB } })).toBe(1);
  });

  it('PM B archives and then activates a user created by PM A', async () => {
    const archived = await archive.archiveUser(actorB, userId2, { reason: 'OTHER', note: 'Archived by the second PM.' });
    expect(archived.archivedAt).not.toBeNull();
    expect((await prisma.user.findUniqueOrThrow({ where: { userId: userId2 }, select: { archivedAt: true } })).archivedAt).not.toBeNull();

    const active = await activate.activateUser(actorB, userId2, { departureDate: '2099-06-01' });
    expect(active.archivedAt).toBeNull();
  });

  it('PM B renames and deletes a team created by PM A', async () => {
    await teams.renameTeam(actorB, team2Id, `Renamed ${run}`);
    expect((await prisma.team.findUniqueOrThrow({ where: { id: team2Id }, select: { name: true } })).name).toBe(`Renamed ${run}`);
    await teams.deleteTeam(actorB, team2Id);
    expect(await prisma.team.count({ where: { id: team2Id } })).toBe(0);
  });

  describe('a PM of ANOTHER workspace changes and sees nothing', () => {
    it('cannot edit a user', async () => {
      await expect(edit.updateUser(actorOther, userId3, editInput({ name: 'Hacked', email: `hacked-${run}@example.test` }))).rejects.toBeInstanceOf(NotFoundException);
      expect((await prisma.user.findUniqueOrThrow({ where: { userId: userId3 }, select: { name: true } })).name).toBe(`User ${userId3}`);
    });

    it('cannot write feedback', async () => {
      await expect(feedback.saveFeedback(actorOther, userId3, 'Hello')).rejects.toBeInstanceOf(NotFoundException);
      expect(await prisma.feedbackVersion.count({ where: { userId: userId3 } })).toBe(0);
    });

    it('cannot archive or activate a user', async () => {
      await expect(archive.archiveUser(actorOther, userId3, { reason: 'OTHER', note: 'Nope.' })).rejects.toBeInstanceOf(NotFoundException);
      expect((await prisma.user.findUniqueOrThrow({ where: { userId: userId3 }, select: { archivedAt: true } })).archivedAt).toBeNull();

      await prisma.user.update({ where: { userId: userId3 }, data: { archivedAt: new Date() } });
      await expect(activate.activateUser(actorOther, userId3, { departureDate: '2099-06-01' })).rejects.toBeInstanceOf(NotFoundException);
      expect((await prisma.user.findUniqueOrThrow({ where: { userId: userId3 }, select: { archivedAt: true } })).archivedAt).not.toBeNull();
    });

    it('cannot rename or delete a team', async () => {
      await expect(teams.renameTeam(actorOther, teamId, 'Hacked')).rejects.toBeInstanceOf(NotFoundException);
      await expect(teams.deleteTeam(actorOther, teamId)).rejects.toBeInstanceOf(NotFoundException);
      expect(await prisma.team.count({ where: { id: teamId, workspaceId } })).toBe(1);
    });

    it('does not list the teams of the first workspace', async () => {
      const { items } = await teams.listTeams(actorOther);
      expect(items.map((t) => t.id)).not.toContain(teamId);
    });
  });
});
