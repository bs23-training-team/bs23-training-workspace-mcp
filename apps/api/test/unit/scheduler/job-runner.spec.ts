import { JobRunner } from '../../../src/scheduler/job-runner.js';

const fakeLogger = () => ({ log: vi.fn(), warn: vi.fn(), error: vi.fn() });

describe('JobRunner', () => {
  it('logs the start and the result counts, and reports done', async () => {
    const logger = fakeLogger();
    const runner = new JobRunner('Sweep', async () => ({ submitted: 3, failed: 0 }), logger);

    expect(await runner.run()).toBe('done');

    expect(logger.log).toHaveBeenNthCalledWith(1, 'Sweep: started');
    expect(logger.log.mock.calls[1]![0]).toMatch(/^Sweep: done in \d+ ms \(submitted=3, failed=0\)$/);
    expect(logger.error).not.toHaveBeenCalled();
  });

  it('logs an error by its class name and code only, and the next run still happens', async () => {
    const logger = fakeLogger();
    const failure = Object.assign(new TypeError('row BS23001 could not be read'), { code: 'P2002' });
    const work = vi.fn<() => Promise<Record<string, number>>>().mockRejectedValueOnce(failure).mockResolvedValue({ handled: 1 });
    const runner = new JobRunner('Refresh', work, logger);

    expect(await runner.run()).toBe('failed');
    expect(logger.error).toHaveBeenCalledTimes(1);
    const line = logger.error.mock.calls[0]![0] as string;
    expect(line).toContain('Refresh: failed');
    expect(line).toContain('TypeError P2002');
    expect(line).not.toContain('BS23001');

    expect(await runner.run()).toBe('done');
    expect(work).toHaveBeenCalledTimes(2);
  });

  it('names a thrown value that is not an error without printing it', async () => {
    const logger = fakeLogger();
    const runner = new JobRunner('Odd', () => Promise.reject('secret text'), logger);

    expect(await runner.run()).toBe('failed');
    expect(logger.error.mock.calls[0]![0]).toContain('UnknownError');
    expect(logger.error.mock.calls[0]![0]).not.toContain('secret text');
  });

  it('skips a run that starts while the previous one is still going', async () => {
    const logger = fakeLogger();
    let release!: () => void;
    const work = vi.fn(() => new Promise<Record<string, number>>((resolve) => { release = () => resolve({ done: 1 }); }));
    const runner = new JobRunner('Slow', work, logger);

    const first = runner.run();
    expect(await runner.run()).toBe('skipped');
    expect(work).toHaveBeenCalledTimes(1);
    expect(logger.warn).toHaveBeenCalledTimes(1);

    release();
    expect(await first).toBe('done');
    const third = runner.run();
    expect(work).toHaveBeenCalledTimes(2);
    release();
    expect(await third).toBe('done');
  });
});
