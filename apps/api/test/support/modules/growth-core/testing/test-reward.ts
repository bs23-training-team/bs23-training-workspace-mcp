import type { PrismaService } from '../../../../../src/prisma/prisma.service.js';
import { PrismaUserDirectory } from '../../../../../src/modules/growth-core/xp/prisma-user-directory.js';
import { RewardService } from '../../../../../src/modules/growth-core/xp/reward.service.js';
import { XpLedgerService } from '../../../../../src/modules/growth-core/xp/xp-ledger.service.js';
import { XpRulesService } from '../../../../../src/modules/growth-core/xp/xp-rules.service.js';
import { FakeLevelsPort } from './fake-levels-port.js';
import { FakeNotificationPort } from './fake-notification-port.js';

/**
 * A RewardService on the real database (ledger, rules and users) with in-memory levels and notices, for the real-database specs.
 * Reading the rules creates the workspace's XpRule row, so a spec that uses it must delete that row before its workspace.
 */
export function testReward(prisma: PrismaService, notices = new FakeNotificationPort()): RewardService {
  return new RewardService(
    new XpLedgerService(prisma),
    new XpRulesService(prisma),
    new PrismaUserDirectory(prisma),
    new FakeLevelsPort(notices),
    prisma,
  );
}
