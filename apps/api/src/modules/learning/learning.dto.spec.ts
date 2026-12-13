import {
    type CanActivate,
    type ExecutionContext,
    type INestApplication,
} from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import request from 'supertest';

import { validateEnv } from '../../config/env.validation.js';
import { PrismaModule } from '../../prisma/prisma.module.js';
import { IdentityModule } from '../identity/identity.module.js';
import { JwtAuthGuard } from '../identity/guards/jwt-auth.guard.js';
import { LearningController } from './learning.controller.js';
import { LearningService } from './learning.service.js';
import { ensureLearningTestJwtSecrets } from './testing/test-env.js';
import { configureApp } from '../../config/configure-app.js';

/**
 * The request bodies of the learning routes, through the **real** validation pipe.
 *
 * The point of this suite is the DTO: a learner may set NOT_STARTED, SELF_DONE or SKIPPED, and
 * never MASTERED. MASTERED belongs to the PM who finalises an assessment (FR-ASM-06), so a body
 * that carries it must be refused with a 400 before the service ever sees it.
 *
 * The service is a stub: this suite is about the body, not about the rules of the service (those
 * are in learning.service.spec.ts). The validation pipe and the RolesGuard are the real ones.
 * The sign-in guard is a stub that stands in for a signed-in learner — the real guard is
 * exercised by the identity module's own tests.
 */

/** Stands in for JwtAuthGuard: the request carries a signed-in learner. */
class LearnerGuard implements CanActivate {
    canActivate(context: ExecutionContext): boolean {
        const request = context.switchToHttp().getRequest();
        request.user = {
            sub: 'BS23001',
            sid: 's2',
            workspaceId: 'ws1',
            role: 'USER',
        };
        return true;
    }
}

describe('the learning request bodies', () => {
    // The module below imports E01's IdentityModule, which refuses to start without two different
    // JWT secrets of at least 32 characters each. CI sets those only for the e2e job, so the
    // unit-test job supplies its own throwaway values before the container is created.
    ensureLearningTestJwtSecrets();

    const learning = {
        getRoadmap: vi.fn(),
        getCourse: vi.fn(),
        getTopic: vi.fn(),
        getLesson: vi.fn(),
        setTopicState: vi.fn(),
        completeLesson: vi.fn(),
    };

    let app: INestApplication;
    // The application that was actually started, if it was. Kept apart from `app` so the tests can
    // use it without a null check and the teardown can skip it when the start-up failed.
    let started: INestApplication | undefined;

    beforeAll(async () => {
        const moduleRef = await Test.createTestingModule({
            imports: [
                ConfigModule.forRoot({ isGlobal: true, validate: validateEnv }),
                PrismaModule,
                IdentityModule,
            ],
            controllers: [LearningController],
            providers: [{ provide: LearningService, useValue: learning }],
        })
            .overrideGuard(JwtAuthGuard)
            .useValue(new LearnerGuard())
            .compile();

        app = moduleRef.createNestApplication();
        configureApp(app);
        started = app;
        await app.init();
    });

    afterAll(async () => {
        // When the container failed to build or the app failed to start, `started` is undefined
        // and the original initialisation error is the one worth reporting. Closing is skipped
        // rather than allowed to throw over it.
        await started?.close();
        started = undefined;
    });

    beforeEach(() => {
        vi.clearAllMocks();
        learning.setTopicState.mockResolvedValue({
            moduleId: 'm1',
            state: 'SELF_DONE',
            updatedAt: '2026-11-20T00:00:00.000Z',
        });
    });

    describe('PUT topics/:moduleId/state', () => {
        it('accepts the three states a learner may set', async () => {
            for (const state of ['NOT_STARTED', 'SELF_DONE', 'SKIPPED']) {
                const res = await request(app.getHttpServer())
                    .put('/learning/topics/m1/state')
                    .send({ state });

                expect(res.status).toBe(200);
                expect(learning.setTopicState).toHaveBeenCalledWith(
                    { role: 'USER', userId: 'BS23001', workspaceId: 'ws1' },
                    'm1',
                    state,
                );
            }
        });

        it('refuses MASTERED with a 400', async () => {
            const res = await request(app.getHttpServer())
                .put('/learning/topics/m1/state')
                .send({ state: 'MASTERED' });

            expect(res.status).toBe(400);
            expect(learning.setTopicState).not.toHaveBeenCalled();
        });

        it('refuses a body that carries no state with a 400', async () => {
            const res = await request(app.getHttpServer())
                .put('/learning/topics/m1/state')
                .send({});

            expect(res.status).toBe(400);
            expect(learning.setTopicState).not.toHaveBeenCalled();
        });

        it('refuses a state that is not a state at all with a 400', async () => {
            const res = await request(app.getHttpServer())
                .put('/learning/topics/m1/state')
                .send({ state: 'DONE' });

            expect(res.status).toBe(400);
            expect(learning.setTopicState).not.toHaveBeenCalled();
        });

        it('does not let the body choose the learner or the workspace', async () => {
            const res = await request(app.getHttpServer())
                .put('/learning/topics/m1/state')
                .send({ state: 'SELF_DONE', userId: 'PM001', workspaceId: 'ws-other' });

            expect(res.status).toBe(200);
            // The learner is the signed-in one; the body cannot name another.
            expect(learning.setTopicState).toHaveBeenCalledWith(
                { role: 'USER', userId: 'BS23001', workspaceId: 'ws1' },
                'm1',
                'SELF_DONE',
            );
        });
    });

    describe('POST lessons/:lessonId/complete', () => {
        it('accepts a body without the video flag', async () => {
            learning.completeLesson.mockResolvedValue({
                lessonId: 'l1',
                moduleId: 'm1',
                completed: true,
                completedAt: '2026-11-20T00:00:00.000Z',
                videoCompletedAt: null,
            });

            const res = await request(app.getHttpServer())
                .post('/learning/lessons/l1/complete')
                .send({});

            expect(res.status).toBe(201);
            expect(learning.completeLesson).toHaveBeenCalledWith(
                { role: 'USER', userId: 'BS23001', workspaceId: 'ws1' },
                'l1',
                false,
            );
        });

        it('accepts the video flag', async () => {
            learning.completeLesson.mockResolvedValue({
                lessonId: 'l1',
                moduleId: 'm1',
                completed: true,
                completedAt: '2026-11-20T00:00:00.000Z',
                videoCompletedAt: '2026-11-20T00:00:00.000Z',
            });

            const res = await request(app.getHttpServer())
                .post('/learning/lessons/l1/complete')
                .send({ videoCompleted: true });

            expect(res.status).toBe(201);
            expect(learning.completeLesson).toHaveBeenCalledWith(
                { role: 'USER', userId: 'BS23001', workspaceId: 'ws1' },
                'l1',
                true,
            );
        });

        it('refuses a video flag that is not a boolean with a 400', async () => {
            const res = await request(app.getHttpServer())
                .post('/learning/lessons/l1/complete')
                .send({ videoCompleted: 'yes' });

            expect(res.status).toBe(400);
            expect(learning.completeLesson).not.toHaveBeenCalled();
        });
    });
});
