import { Controller, Get, Param, Query } from '@nestjs/common';
import { Roles } from '../identity/decorators/access.decorators.js';
import { sprintValidation } from './dto/base.dto.js';
import { BoardQueryDto } from './dto/sprint.dto.js';
import type {
  SprintBoardView,
  SprintSummaryView,
} from './dto/sprint-response.dto.js';
import { CurrentActor, SprintHttp } from './http/actor.guard.js';
import type { SprintActor } from './http/actor.js';
import { PmUserSprintService } from './pm-user-sprint.service.js';

/**
 * The PM's read-only view of one user's sprint work. The PM comes from the guard, the user id
 * from the URL; the rules are in {@link PmUserSprintService}.
 */
@Controller('pm/sprint/users')
@SprintHttp()
@Roles('PM')
export class PmUserSprintController {
  constructor(private readonly sprint: PmUserSprintService) {}

  /** The last fourteen days of the user. */
  @Get(':userId/summary')
  getSummary(@CurrentActor() actor: SprintActor, @Param('userId') userId: string): Promise<SprintSummaryView> {
    return this.sprint.getSummary(actor, userId);
  }

  /** The tasks of one day of the user. */
  @Get(':userId/board')
  getBoard(
    @CurrentActor() actor: SprintActor,
    @Param('userId') userId: string,
    @Query(sprintValidation(BoardQueryDto)) query: BoardQueryDto,
  ): Promise<SprintBoardView> {
    return this.sprint.getBoard(actor, userId, query.date);
  }
}
