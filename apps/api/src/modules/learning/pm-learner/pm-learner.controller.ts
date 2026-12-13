import { Controller, Get, Param, Req, UnauthorizedException, UseGuards } from '@nestjs/common';

import { Roles } from '../../identity/decorators/access.decorators.js';
import { JwtAuthGuard } from '../../identity/guards/jwt-auth.guard.js';
import { RolesGuard } from '../../identity/guards/roles.guard.js';

import type { LearnerRoadmap } from '@bs23/contracts';
import { PmLearnerService } from './pm-learner.service.js';

/** `req.user` as the login guard sets it. */
interface PmRequest {
    user?: { workspaceId?: string };
}

/** The workspace of the signed-in PM. `@Roles('PM')` has already refused every other role. */
function workspaceOf(req: PmRequest): string {
    const workspaceId = req.user?.workspaceId;
    if (!workspaceId) {
        throw new UnauthorizedException('User authentication is required.');
    }
    return workspaceId;
}

/**
 * The PM's read-only view of one user's learning. The PM comes from `req.user`, the user id from the
 * URL; the rules are in {@link PmLearnerService}.
 */
@Controller('learning/users')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('PM')
export class PmLearnerController {
    constructor(private readonly learner: PmLearnerService) {}

    /** The courses assigned to the user, with progress. */
    @Get(':userId/roadmap')
    getRoadmap(@Req() req: PmRequest, @Param('userId') userId: string): Promise<LearnerRoadmap> {
        return this.learner.getRoadmap(workspaceOf(req), userId);
    }
}
