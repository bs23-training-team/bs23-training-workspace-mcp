import { isLocalDatabaseUrl } from '../../../config/local-database.js';
import { Inject, Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../../../prisma/prisma.service.js';
import { addDays, firstDayOfPreviousMonth, todayDhaka } from '../calc/dhaka-date.js';
import { ErpSyncService } from './erp-sync.service.js';

const DUMMY_IDS = ['DUMMY-001', 'DUMMY-002', 'DUMMY-003', 'DUMMY-004'];

/**
 * Dev only. Maps up to four existing demo users to DUMMY-001..004 and runs the sync once.
 * Runs only when ERP_PROVIDER is dummy, NODE_ENV is not production, ATTENDANCE_DUMMY_BOOT is not false
 * and DATABASE_URL points to this computer (localhost). It writes dummy rows, so it must never touch a
 * shared database such as Neon.
 * Safe to run many times. Never stops the API from starting.
 */
@Injectable()
export class AttendanceDevBootstrap implements OnApplicationBootstrap {
  private readonly logger = new Logger(AttendanceDevBootstrap.name);

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(ConfigService) private readonly cfg: ConfigService,
    @Inject(ErpSyncService) private readonly sync: ErpSyncService,
  ) {}

  /** Replaceable clock (tests). */
  now: () => Date = () => new Date();

  async onApplicationBootstrap(): Promise<void> {
    if (!this.enabled()) {
      if (!this.databaseIsLocal()) {
        this.logger.warn(
          "Dummy ERP bootstrap skipped: DATABASE_URL is not a local database. Dummy rows are written to a local database only.",
        );
      }
      return;
    }
    try {
      await this.bootstrap();
    } catch (err) {
      this.logger.warn(`Dummy attendance bootstrap skipped: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  enabled(): boolean {
    const env = this.cfg.get<string>('NODE_ENV') ?? process.env['NODE_ENV'];
    return (
      (this.cfg.get<string>('ERP_PROVIDER')?.trim() || 'dummy') === 'dummy' &&
      env !== 'production' &&
      String(this.cfg.get<string>('ATTENDANCE_DUMMY_BOOT', 'true')).toLowerCase() !== 'false' &&
      this.databaseIsLocal()
    );
  }

  /** True when DATABASE_URL is unset (the app could not connect anyway) or its host is this computer. */
  databaseIsLocal(): boolean {
    const url = this.cfg.get<string>('DATABASE_URL') ?? process.env['DATABASE_URL'];
    if (!url) return true;
    return isLocalDatabaseUrl(url);
  }

  async bootstrap(): Promise<void> {
    const first = await this.prisma.user.findFirst({
      orderBy: { userId: 'asc' },
      select: { workspaceId: true },
    });
    if (!first) {
      // The guide says to ask when no demo trainee exists. At runtime we can only say so.
      this.logger.warn('No demo users found. Run `pnpm db:seed`, then restart. Dummy ERP sync skipped.');
      return;
    }
    const { workspaceId } = first;

    const users = await this.prisma.user.findMany({
      where: { workspaceId, archivedAt: null },
      orderBy: { userId: 'asc' },
      take: DUMMY_IDS.length,
      select: { userId: true, pmId: true },
    });

    for (const [i, user] of users.entries()) {
      const externalId = DUMMY_IDS[i]!;
      const exists = await this.prisma.identityMapping.findFirst({
        where: { workspaceId, kind: 'ERP', OR: [{ externalId }, { userId: user.userId }] },
        select: { id: true },
      });
      if (exists) continue;
      await this.prisma.identityMapping.create({
        data: { workspaceId, userId: user.userId, kind: 'ERP', externalId, mappedById: user.pmId },
      });
    }

    const today = todayDhaka(this.now());
    const result = await this.sync.run({
      workspaceId,
      from: firstDayOfPreviousMonth(today),
      to: addDays(today, -1),
    });
    this.logger.log(`Dummy ERP bootstrap sync: ${JSON.stringify(result)}`);
  }
}
