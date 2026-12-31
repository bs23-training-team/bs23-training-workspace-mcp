import { Injectable, Logger, type OnApplicationBootstrap, type OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { SchedulerRegistry } from '@nestjs/schedule';
import { CronJob, validateCronExpression } from 'cron';
import { ExpertiseSubmissionJob } from '../modules/assessment/expertise-submission.job.js';
import { GrowthTriggersService } from '../modules/growth-core/triggers/growth-triggers.service.js';
import { AccountLifecycleService } from '../modules/identity/account-lifecycle.service.js';
import { AuthRateLimitStore } from '../modules/identity/rate-limit.js';
import { JobRunner, type JobCounts } from './job-runner.js';
import {
  ARCHIVE_DEPARTED,
  ASSESSMENT_SWEEP,
  NIGHTLY_GROWTH,
  RATE_LIMIT_CLEANUP,
  SCHEDULED_JOBS_ENV,
  scheduledJobsAreOn,
  type ScheduledJobSetting,
} from './scheduled-jobs.config.js';

/**
 * Runs the four background jobs inside the API:
 * - the assessment deadline sweep (every 10 minutes), which submits the assessments whose time is up;
 * - the archive of departed users (00:05 Asia/Dhaka), which archives them, ends their sessions and cancels their unused reset links
 *   (`archiveDepartedUsers` in identity/lifecycle.ts, through `AccountLifecycleService`, which also logs the security event);
 * - the nightly streak and badge check (00:10 Asia/Dhaka, `GrowthTriggersService.nightly`), which recalculates every active user's streak so a
 *   missed day shows up and re-checks their automatic badges, and on a Monday tells the PMs about every trainee whose weekly XP dropped. It logs the eight counts of the run;
 * - the cleanup of the sign-in rate-limit counters (00:20 Asia/Dhaka, `AuthRateLimitStore.deleteExpired`), which deletes the rows whose window is over and logs how many it deleted.
 *
 * `SCHEDULED_JOBS=off` starts none of them. Every job is idempotent, so a second API instance running the same job would
 * not do harm; it would only do the work twice.
 */
@Injectable()
export class ScheduledJobsService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(ScheduledJobsService.name);
  private readonly cronJobs: CronJob[] = [];

  constructor(
    private readonly config: ConfigService,
    private readonly registry: SchedulerRegistry,
    private readonly sweep: ExpertiseSubmissionJob,
    private readonly lifecycle: AccountLifecycleService,
    private readonly growth: GrowthTriggersService,
    private readonly rateLimits: AuthRateLimitStore,
  ) {}

  onApplicationBootstrap(): void {
    if (!scheduledJobsAreOn(this.config.get<string>(SCHEDULED_JOBS_ENV))) {
      this.logger.log(`Scheduled jobs are off (${SCHEDULED_JOBS_ENV}=off).`);
      return;
    }
    this.schedule(ASSESSMENT_SWEEP, async () => ({ submitted: await this.sweep.sweep() }));
    this.schedule(ARCHIVE_DEPARTED, async () => ({ archived: (await this.lifecycle.archiveDepartedUsers()).archived }));
    this.schedule(NIGHTLY_GROWTH, async () => {
      const night = await this.growth.nightly(new Date());
      return {
        streaksHandled: night.streaksHandled,
        streaksFailed: night.streaksFailed,
        badgesChecked: night.badgesChecked,
        badgesFailed: night.badgesFailed,
        awarded: night.awarded,
        revoked: night.revoked,
        dropAlerts: night.dropAlerts,
        dropAlertsFailed: night.dropAlertsFailed,
      };
    });
    this.schedule(RATE_LIMIT_CLEANUP, async () => ({ deleted: await this.rateLimits.deleteExpired() }));
  }

  onModuleDestroy(): void {
    for (const job of this.cronJobs) void job.stop();
    this.cronJobs.length = 0;
  }

  private schedule(setting: ScheduledJobSetting, work: () => Promise<JobCounts>): void {
    const cronTime = this.cronFor(setting);
    const runner = new JobRunner(setting.name, work);
    const job = CronJob.from({
      cronTime,
      onTick: () => {
        void runner.run();
      },
      start: false,
      ...(setting.timeZone ? { timeZone: setting.timeZone } : {}),
    });
    this.registry.addCronJob(setting.name, job);
    job.start();
    this.cronJobs.push(job);
    this.logger.log(`Scheduled "${setting.name}": ${cronTime}${setting.timeZone ? ` (${setting.timeZone})` : ''}`);
  }

  /** The cron expression of a job: the environment variable when it is valid, the default otherwise. */
  private cronFor(setting: ScheduledJobSetting): string {
    const value = this.config.get<string>(setting.env)?.trim();
    if (!value) return setting.defaultCron;
    if (validateCronExpression(value).valid) return value;
    this.logger.warn(`${setting.env} is not a valid cron expression. "${setting.name}" uses its default, ${setting.defaultCron}.`);
    return setting.defaultCron;
  }
}
