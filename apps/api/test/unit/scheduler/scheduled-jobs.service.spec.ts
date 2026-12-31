import { Logger } from '@nestjs/common';
import { SchedulerRegistry } from '@nestjs/schedule';
import { ScheduledJobsService } from '../../../src/scheduler/scheduled-jobs.service.js';


/**
 * The jobs run on the fake clock, so these tests check the real cron times: the sweep every 10 minutes, the archive at 00:05, the
 * nightly streak and badge check at 00:10 and the rate-limit cleanup at 00:20 in Asia/Dhaka (UTC+6, so 18:05, 18:10 and 18:20 UTC of the day before).
 */
const SECOND = 1000;
const MINUTE = 60 * SECOND;

/** What `GrowthTriggersService.nightly` returns: the eight counts of one run. */
const NIGHT = { streaksHandled: 5, streaksFailed: 1, badgesChecked: 6, badgesFailed: 0, awarded: 2, revoked: 1, dropAlerts: 3, dropAlertsFailed: 0 };

function setup(env: Record<string, string | undefined> = {}) {
  const sweep = { sweep: vi.fn().mockResolvedValue(2) };
  const growth = { nightly: vi.fn().mockResolvedValue(NIGHT) };
  const lifecycle = { archiveDepartedUsers: vi.fn().mockResolvedValue({ archived: 4 }) };
  const rateLimits = { deleteExpired: vi.fn().mockResolvedValue(7) };
  const registry = new SchedulerRegistry();
  const config = { get: (key: string) => env[key] };
  const service = new ScheduledJobsService(config as never, registry, sweep as never, lifecycle as never, growth as never, rateLimits as never);
  return { service, sweep, growth, lifecycle, rateLimits, registry };
}

describe('ScheduledJobsService', () => {
  let log: ReturnType<typeof vi.spyOn>;
  let warn: ReturnType<typeof vi.spyOn>;
  let error: ReturnType<typeof vi.spyOn>;
  let live: ScheduledJobsService | undefined;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-24T17:59:50.000Z'));
    log = vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    error = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    live = undefined;
  });

  afterEach(() => {
    live?.onModuleDestroy();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  const start = (env?: Record<string, string | undefined>) => {
    const s = setup(env);
    live = s.service;
    s.service.onApplicationBootstrap();
    return s;
  };

  it('starts nothing when SCHEDULED_JOBS is off', () => {
    const { registry } = start({ SCHEDULED_JOBS: 'off' });
    expect(registry.getCronJobs().size).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
    expect(log).toHaveBeenCalledWith(expect.stringContaining('Scheduled jobs are off'));
  });

  it('does not start the rate-limit cleanup when SCHEDULED_JOBS is off, even with its own cron set, and never deletes anything', async () => {
    const { registry, rateLimits } = start({ SCHEDULED_JOBS: 'off', RATE_LIMIT_CLEANUP_CRON: '* * * * *' });
    expect(registry.getCronJobs().has('Auth rate-limit cleanup')).toBe(false);

    await vi.advanceTimersByTimeAsync(25 * 60 * MINUTE);
    expect(rateLimits.deleteExpired).not.toHaveBeenCalled();
  });

  it('treats OFF with spaces the same, and any other value as on', () => {
    expect(start({ SCHEDULED_JOBS: ' OFF ' }).registry.getCronJobs().size).toBe(0);
    live!.onModuleDestroy();
    expect(start({ SCHEDULED_JOBS: 'on' }).registry.getCronJobs().size).toBe(4);
  });

  it('is on when SCHEDULED_JOBS is not set, with the four jobs by name', () => {
    const { registry } = start();
    expect([...registry.getCronJobs().keys()].sort()).toEqual([
      'Archive departed users',
      'Assessment deadline sweep',
      'Auth rate-limit cleanup',
      'Nightly streak and badge check',
    ]);
  });

  it('runs the sweep every 10 minutes, the archive at 00:05, the nightly streak and badge check at 00:10 and the rate-limit cleanup at 00:20 Asia/Dhaka', async () => {
    const { sweep, growth, lifecycle, rateLimits } = start();

    await vi.advanceTimersByTimeAsync(11 * SECOND); // 18:00:01 UTC = 00:00:01 in Dhaka
    expect(sweep.sweep).toHaveBeenCalledTimes(1);
    expect(lifecycle.archiveDepartedUsers).not.toHaveBeenCalled();
    expect(growth.nightly).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(5 * MINUTE); // 00:05:01
    expect(lifecycle.archiveDepartedUsers).toHaveBeenCalledTimes(1);
    expect(growth.nightly).not.toHaveBeenCalled();
    expect(sweep.sweep).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(5 * MINUTE); // 00:10:01
    expect(growth.nightly).toHaveBeenCalledTimes(1);
    expect(growth.nightly.mock.calls[0]![0]).toBeInstanceOf(Date);
    expect(growth.nightly.mock.calls[0]).toHaveLength(1); // every workspace
    expect(sweep.sweep).toHaveBeenCalledTimes(2);
    expect(lifecycle.archiveDepartedUsers).toHaveBeenCalledTimes(1);
    expect(rateLimits.deleteExpired).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(10 * MINUTE); // 00:20:01
    expect(rateLimits.deleteExpired).toHaveBeenCalledTimes(1);
    expect(rateLimits.deleteExpired).toHaveBeenCalledWith();
    expect(growth.nightly).toHaveBeenCalledTimes(1);
    expect(lifecycle.archiveDepartedUsers).toHaveBeenCalledTimes(1);
  });

  it('logs the schedule, the start of a run and its counts', async () => {
    start();
    expect(log).toHaveBeenCalledWith('Scheduled "Archive departed users": 5 0 * * * (Asia/Dhaka)');
    expect(log).toHaveBeenCalledWith('Scheduled "Nightly streak and badge check": 10 0 * * * (Asia/Dhaka)');
    expect(log).toHaveBeenCalledWith('Scheduled "Auth rate-limit cleanup": 20 0 * * * (Asia/Dhaka)');
    expect(log).toHaveBeenCalledWith('Scheduled "Assessment deadline sweep": */10 * * * *');

    await vi.advanceTimersByTimeAsync(11 * SECOND);
    expect(log).toHaveBeenCalledWith('Assessment deadline sweep: started');
    expect(log).toHaveBeenCalledWith(expect.stringMatching(/^Assessment deadline sweep: done in \d+ ms \(submitted=2\)$/));
  });

  it('logs the eight counts of the nightly run', async () => {
    start({ NIGHTLY_GROWTH_CRON: '* * * * *' });
    await vi.advanceTimersByTimeAsync(11 * SECOND + MINUTE);
    expect(log).toHaveBeenCalledWith(
      expect.stringMatching(
        /^Nightly streak and badge check: done in \d+ ms \(streaksHandled=5, streaksFailed=1, badgesChecked=6, badgesFailed=0, awarded=2, revoked=1, dropAlerts=3, dropAlertsFailed=0\)$/,
      ),
    );
  });

  it('logs how many rate-limit rows the cleanup deleted', async () => {
    const { rateLimits } = start({ RATE_LIMIT_CLEANUP_CRON: '* * * * *' });
    await vi.advanceTimersByTimeAsync(11 * SECOND);
    expect(rateLimits.deleteExpired).toHaveBeenCalledTimes(1);
    expect(log).toHaveBeenCalledWith('Auth rate-limit cleanup: started');
    expect(log).toHaveBeenCalledWith(expect.stringMatching(/^Auth rate-limit cleanup: done in \d+ ms \(deleted=7\)$/));
  });

  it('keeps the rate-limit cleanup running after it fails, and uses the default when its cron is not valid', async () => {
    const { rateLimits } = start({ RATE_LIMIT_CLEANUP_CRON: '* * * * *' });
    rateLimits.deleteExpired.mockRejectedValueOnce(new Error('database is down')).mockResolvedValue(0);
    await vi.advanceTimersByTimeAsync(11 * SECOND + MINUTE);
    expect(rateLimits.deleteExpired).toHaveBeenCalledTimes(2);
    expect(error).toHaveBeenCalledWith(expect.stringContaining('Auth rate-limit cleanup: failed'));

    live!.onModuleDestroy();
    start({ RATE_LIMIT_CLEANUP_CRON: 'nightly' });
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('RATE_LIMIT_CLEANUP_CRON is not a valid cron expression'));
    expect(log).toHaveBeenCalledWith('Scheduled "Auth rate-limit cleanup": 20 0 * * * (Asia/Dhaka)');
  });

  it('reads the times from the environment', async () => {
    const { sweep } = start({ ASSESSMENT_SWEEP_CRON: '* * * * *' });
    await vi.advanceTimersByTimeAsync(11 * SECOND + 2 * MINUTE);
    expect(sweep.sweep).toHaveBeenCalledTimes(3);
  });

  it('uses the default and warns when a cron expression is not valid', async () => {
    const { sweep } = start({ ASSESSMENT_SWEEP_CRON: 'every ten minutes' });
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('ASSESSMENT_SWEEP_CRON is not a valid cron expression'));
    expect(warn).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(11 * SECOND);
    expect(sweep.sweep).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(3 * MINUTE);
    expect(sweep.sweep).toHaveBeenCalledTimes(1);
  });

  it('keeps running after a job fails', async () => {
    const { sweep } = start({ ASSESSMENT_SWEEP_CRON: '* * * * *' });
    sweep.sweep.mockRejectedValueOnce(new Error('database is down')).mockResolvedValue(1);

    await vi.advanceTimersByTimeAsync(11 * SECOND + MINUTE);

    expect(sweep.sweep).toHaveBeenCalledTimes(2);
    expect(error).toHaveBeenCalledWith(expect.stringContaining('Assessment deadline sweep: failed'));
  });

  it('skips a sweep while the previous sweep is still running', async () => {
    const { sweep } = start({ ASSESSMENT_SWEEP_CRON: '* * * * *' });
    let release!: () => void;
    sweep.sweep.mockImplementationOnce(() => new Promise<number>((resolve) => { release = () => resolve(0); }));

    await vi.advanceTimersByTimeAsync(11 * SECOND + 2 * MINUTE);
    expect(sweep.sweep).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('the previous run is still going'));

    release();
    await vi.advanceTimersByTimeAsync(MINUTE);
    expect(sweep.sweep).toHaveBeenCalledTimes(2);
  });

  it('survives an error in the archive and in the nightly streak and badge check', async () => {
    const { growth, lifecycle } = start({ ARCHIVE_DEPARTED_CRON: '* * * * *', NIGHTLY_GROWTH_CRON: '* * * * *' });
    lifecycle.archiveDepartedUsers.mockRejectedValue(new Error('no'));
    growth.nightly.mockRejectedValueOnce(new Error('no')).mockResolvedValue(NIGHT);

    await vi.advanceTimersByTimeAsync(11 * SECOND + MINUTE);

    expect(lifecycle.archiveDepartedUsers).toHaveBeenCalledTimes(2);
    expect(growth.nightly).toHaveBeenCalledTimes(2);
  });

  it('stops every timer when the module is destroyed', () => {
    const { service } = start();
    expect(vi.getTimerCount()).toBeGreaterThan(0);
    service.onModuleDestroy();
    expect(vi.getTimerCount()).toBe(0);
  });
});
