import { Injectable } from '@nestjs/common';
import type {
  SprintBoardView,
  SprintHistoryView,
  SprintSummaryView,
} from './dto/sprint-response.dto.js';
import { SprintError } from './errors.js';
import { workspaceIdOf, type SprintActor } from './http/actor.js';
import { SprintRepository } from './sprint.repository.js';
import { SprintService } from './sprint.service.js';

/**
 * What a PM sees about the sprint work of one user (the "Sprint & recent work" part of the user's
 * profile in the directory).
 *
 * ## Read only, and the same answer as the user's own page
 *
 * The summary, the history and the day board are produced by the same code the user's own routes
 * use ({@link SprintService}); this service only chooses whose rows are read. Nothing is written.
 *
 * ## Every PM of the workspace may read it
 *
 * Every PM sees every user (docs/architecture.md section 4.3). The user must belong to the PM's
 * workspace; a user of another workspace is "not found". The PM's write routes
 * (`PmSprintService`: the owner reply) follow the same rule: any PM of the workspace.
 */
@Injectable()
export class PmUserSprintService {
  constructor(
    private readonly repository: SprintRepository,
    private readonly sprint: SprintService,
  ) {}

  /** The last fourteen days of the user. */
  async getSummary(pm: SprintActor, userId: string): Promise<SprintSummaryView> {
    return this.sprint.getSummary(await this.asUser(pm, userId));
  }

  /** The days the user submitted, newest first, one page at a time. */
  async getHistory(
    pm: SprintActor,
    userId: string,
    query: { cursor?: string; limit?: number },
  ): Promise<SprintHistoryView> {
    return this.sprint.getHistory(await this.asUser(pm, userId), query);
  }

  /** The tasks of one day of the user. */
  async getBoard(pm: SprintActor, userId: string, date?: string): Promise<SprintBoardView> {
    return this.sprint.getBoard(await this.asUser(pm, userId), date);
  }

  /** The user as the user-side code expects the caller: only after the user is found in the PM's workspace. */
  private async asUser(pm: SprintActor, userId: string): Promise<SprintActor> {
    const workspaceId = workspaceIdOf(pm);
    const user = await this.repository.findUser(workspaceId, userId);
    if (!user) {
      throw new SprintError('NOT_FOUND', 'No such user');
    }
    return { role: 'USER', userId: user.userId, workspaceId };
  }
}
