/**
 * The settings of the scheduled jobs. Every value can be changed with an environment variable; the defaults are what
 * the pilot runs with. Documented in apps/api/README.md and apps/api/.env.example.
 */

/** The organisation's time zone. The daily jobs run at night here. */
const ORG_TIME_ZONE = 'Asia/Dhaka';

/** "off" turns every scheduled job off (tests, a second API instance). Anything else, or nothing, leaves them on. */
export const SCHEDULED_JOBS_ENV = 'SCHEDULED_JOBS';

export function scheduledJobsAreOn(value: string | undefined): boolean {
  return (value ?? '').trim().toLowerCase() !== 'off';
}

export interface ScheduledJobSetting {
  /** The name used in the log. */
  name: string;
  /** The environment variable that overrides the schedule. */
  env: string;
  /** A five-field cron expression. */
  defaultCron: string;
  /** Unset means the time zone of the server. */
  timeZone?: string;
}

export const ASSESSMENT_SWEEP: ScheduledJobSetting = {
  name: 'Assessment deadline sweep',
  env: 'ASSESSMENT_SWEEP_CRON',
  defaultCron: '*/10 * * * *',
};

export const ARCHIVE_DEPARTED: ScheduledJobSetting = {
  name: 'Archive departed users',
  env: 'ARCHIVE_DEPARTED_CRON',
  defaultCron: '5 0 * * *',
  timeZone: ORG_TIME_ZONE,
};

export const NIGHTLY_GROWTH: ScheduledJobSetting = {
  name: 'Nightly streak and badge check',
  env: 'NIGHTLY_GROWTH_CRON',
  defaultCron: '10 0 * * *',
  timeZone: ORG_TIME_ZONE,
};

export const RATE_LIMIT_CLEANUP: ScheduledJobSetting = {
  name: 'Auth rate-limit cleanup',
  env: 'RATE_LIMIT_CLEANUP_CRON',
  defaultCron: '20 0 * * *',
  timeZone: ORG_TIME_ZONE,
};
