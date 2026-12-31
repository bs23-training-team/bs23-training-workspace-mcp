import type { Db } from '../ports/db.js';
import type { SprintSourcePort, SprintSubmissionFact } from '../ports/sprint-source.port.js';

/**
 * The days a user submitted a sprint, read from the sprint module's SprintSubmission
 * table. Read only (docs/architecture.md §3.3 rule 5): growth-core never writes sprint data.
 * `day` and `onTime` are what the sprint module stored when the sprint was submitted.
 */
export class PrismaSprintSource implements SprintSourcePort {
  async submissionsOf(db: Db, userId: string): Promise<SprintSubmissionFact[]> {
    const rows = await db.sprintSubmission.findMany({
      where: { userId },
      orderBy: { date: 'asc' },
      select: { date: true, onTime: true },
    });
    return rows.map((r) => ({ day: r.date.toISOString().slice(0, 10), onTime: r.onTime }));
  }
}
