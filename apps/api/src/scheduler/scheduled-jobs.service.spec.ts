import { Logger } from '@nestjs/common';
import { SchedulerRegistry } from '@nestjs/schedule';
import { ScheduledJobsService } from './scheduled-jobs.service.js';


/**
 * The jobs run on the fake clock, so these tests check the real cron times: the sweep every 10 minutes, the archive at 00:05 and the
 * streak refresh at 00:10 in Asia/Dhaka (UTC+6, so 18:05 and 18:10 UTC of the day before).
 */
const SECOND = 1000;
const MINUTE = 60 * SECOND;

function setup(env: Record<string, string | undefined> = {}) {
  const sweep = { sweep: vi.fn().mockResolvedValue(2) };
  const streaks = { runStreakRefresh: vi.fn().mockResolvedValue({ handled: 5, failed: 1 }) };
  const lifecycle = { archiveDepartedUsers: vi.fn().mockResolvedValue({ archived: 4 }) };
  const registry = new SchedulerRegistry();
  const config = { get: (key: string) => env[key] };
  const service = new ScheduledJobsService(config as never, registry, sweep as never, lifecycle as never, streaks as never);
  return { service, sweep, streaks, lifecycle, registry };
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

  it('treats OFF with spaces the same, and any other value as on', () => {
    expect(start({ SCHEDULED_JOBS: ' OFF ' }).registry.getCronJobs().size).toBe(0);
    live!.onModuleDestroy();
    expect(start({ SCHEDULED_JOBS: 'on' }).registry.getCronJobs().size).toBe(3);
  });

  it('is on when SCHEDULED_JOBS is not set, with the three jobs by name', () => {
    const { registry } = start();
    expect([...registry.getCronJobs().keys()].sort()).toEqual(['Archive departed users', 'Assessment deadline sweep', 'Streak refresh']);
  });

  it('runs the sweep every 10 minutes, the archive at 00:05 and the streak refresh at 00:10 Asia/Dhaka', async () => {
    const { sweep, streaks, lifecycle } = start();

    await vi.advanceTimersByTimeAsync(11 * SECOND); // 18:00:01 UTC = 00:00:01 in Dhaka
    expect(sweep.sweep).toHaveBeenCalledTimes(1);
    expect(lifecycle.archiveDepartedUsers).not.toHaveBeenCalled();
    expect(streaks.runStreakRefresh).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(5 * MINUTE); // 00:05:01
    expect(lifecycle.archiveDepartedUsers).toHaveBeenCalledTimes(1);
    expect(streaks.runStreakRefresh).not.toHaveBeenCalled();
    expect(sweep.sweep).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(5 * MINUTE); // 00:10:01
    expect(streaks.runStreakRefresh).toHaveBeenCalledTimes(1);
    expect(streaks.runStreakRefresh.mock.calls[0]![0]).toBeInstanceOf(Date);
    expect(sweep.sweep).toHaveBeenCalledTimes(2);
    expect(lifecycle.archiveDepartedUsers).toHaveBeenCalledTimes(1);
  });

  it('logs the schedule, the start of a run and its counts', async () => {
    start();
    expect(log).toHaveBeenCalledWith('Scheduled "Archive departed users": 5 0 * * * (Asia/Dhaka)');
    expect(log).toHaveBeenCalledWith('Scheduled "Streak refresh": 10 0 * * * (Asia/Dhaka)');
    expect(log).toHaveBeenCalledWith('Scheduled "Assessment deadline sweep": */10 * * * *');

    await vi.advanceTimersByTimeAsync(11 * SECOND);
    expect(log).toHaveBeenCalledWith('Assessment deadline sweep: started');
    expect(log).toHaveBeenCalledWith(expect.stringMatching(/^Assessment deadline sweep: done in \d+ ms \(submitted=2\)$/));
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

  it('survives an error in the archive and in the streak refresh', async () => {
    const { streaks, lifecycle } = start({ ARCHIVE_DEPARTED_CRON: '* * * * *', STREAK_REFRESH_CRON: '* * * * *' });
    lifecycle.archiveDepartedUsers.mockRejectedValue(new Error('no'));
    streaks.runStreakRefresh.mockRejectedValueOnce(new Error('no')).mockResolvedValue({ handled: 0, failed: 0 });

    await vi.advanceTimersByTimeAsync(11 * SECOND + MINUTE);

    expect(lifecycle.archiveDepartedUsers).toHaveBeenCalledTimes(2);
    expect(streaks.runStreakRefresh).toHaveBeenCalledTimes(2);
  });

  it('stops every timer when the module is destroyed', () => {
    const { service } = start();
    expect(vi.getTimerCount()).toBeGreaterThan(0);
    service.onModuleDestroy();
    expect(vi.getTimerCount()).toBe(0);
  });
});
