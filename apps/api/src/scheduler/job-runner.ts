import { Logger } from '@nestjs/common';

/** What a job reports when it finishes: plain counts, never names, ids or other personal data. */
export type JobCounts = Record<string, number>;

export type JobOutcome = 'done' | 'failed' | 'skipped';

/**
 * Runs one scheduled job in a safe way:
 * - it logs the start, the result counts and any error;
 * - an error is logged and swallowed, so the next scheduled run still happens;
 * - a run that starts while the previous one is still going is skipped.
 *
 * An error is logged by its class name and its short code only, because the message of a database or a
 * network error can contain data from a row.
 */
export class JobRunner {
  private running = false;

  constructor(
    private readonly name: string,
    private readonly work: () => Promise<JobCounts>,
    private readonly logger: Pick<Logger, 'log' | 'warn' | 'error'> = new Logger('ScheduledJobs'),
  ) {}

  /** Never rejects. */
  async run(): Promise<JobOutcome> {
    if (this.running) {
      this.logger.warn(`${this.name}: the previous run is still going, this run is skipped`);
      return 'skipped';
    }
    this.running = true;
    const startedAt = Date.now();
    this.logger.log(`${this.name}: started`);
    try {
      const counts = await this.work();
      this.logger.log(`${this.name}: done in ${Date.now() - startedAt} ms (${formatCounts(counts)})`);
      return 'done';
    } catch (error) {
      this.logger.error(`${this.name}: failed after ${Date.now() - startedAt} ms (${describeError(error)}). The next run will try again.`);
      return 'failed';
    } finally {
      this.running = false;
    }
  }
}

function formatCounts(counts: JobCounts): string {
  const parts = Object.entries(counts).map(([key, value]) => `${key}=${value}`);
  return parts.length > 0 ? parts.join(', ') : 'no counts';
}

/** The class name of an error and, when it has one, its short code (for example a Prisma "P2002"). Never the message. */
function describeError(error: unknown): string {
  if (!(error instanceof Error)) return 'UnknownError';
  const code = (error as { code?: unknown }).code;
  return typeof code === 'string' && /^[A-Za-z0-9_]{1,24}$/.test(code) ? `${error.name} ${code}` : error.name;
}
