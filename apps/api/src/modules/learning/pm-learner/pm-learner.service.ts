import { Injectable, NotFoundException } from '@nestjs/common';

import { PrismaService } from '../../../prisma/prisma.service.js';
import { LearningService } from '../learning.service.js';
import type { LearnerRoadmap } from '@bs23/contracts';
import { ProgressService, type AssignmentProgress } from '../progress/progress.service.js';

/**
 * What a PM sees about the learning of one user (the "Learning & course results" part of the user's
 * profile in the directory).
 *
 * ## Read only, and the same answer as the user's own page
 *
 * The roadmap and the assignment results are produced by the same code the user's own routes use
 * ({@link LearningService.getRoadmap} and {@link ProgressService.getAssignmentProgress}); this service
 * only chooses whose rows are read. Nothing is written and nothing is marked, so opening a user's
 * page never changes the user's progress.
 *
 * ## Every PM of the workspace may read it
 *
 * Every PM sees every user (docs/architecture.md section 4.3). The user must belong to the PM's
 * workspace; a user of another workspace is "not found". Writes (grading, approving, assigning)
 * follow the same rule: any PM of the workspace.
 */
@Injectable()
export class PmLearnerService {
    constructor(
        private readonly prisma: PrismaService,
        private readonly learning: LearningService,
        private readonly progress: ProgressService,
    ) {}

    /** The courses assigned to the user, with topics, lessons and progress. */
    async getRoadmap(workspaceId: string, userId: string): Promise<LearnerRoadmap> {
        await this.requireUser(workspaceId, userId);
        return this.learning.getRoadmap({ role: 'USER', userId, workspaceId });
    }

    /** The assignment results of the user. */
    async getProgress(workspaceId: string, userId: string): Promise<AssignmentProgress> {
        await this.requireUser(workspaceId, userId);
        return this.progress.getAssignmentProgress(workspaceId, userId);
    }

    private async requireUser(workspaceId: string, userId: string): Promise<void> {
        const user = await this.prisma.user.findFirst({ where: { userId, workspaceId }, select: { userId: true } });
        if (!user) {
            throw new NotFoundException('User not found.');
        }
    }
}
