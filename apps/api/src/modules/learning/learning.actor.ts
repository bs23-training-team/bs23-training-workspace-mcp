import { ForbiddenException, UnauthorizedException } from '@nestjs/common';

/**
 * The signed-in learner (a `User`), taken from `req.user`.
 */
export interface LearnerActor {
    role: 'USER';
    userId: string;
    workspaceId: string;
}

/**
 * Shape of `req.user` populated by the `JwtAuthGuard` (docs/architecture.md §3.3 rule 7).
 * - `sub`: authenticated account ID (`Pm.pmId` for PM, `User.userId` for USER)
 * - `sid`: ID of the current Session
 * - `workspaceId`: the account's workspace
 * - `role`: `'PM' | 'USER'`
 */
interface AuthUserPayload {
    sub?: string;
    sid?: string;
    workspaceId?: string;
    role?: 'PM' | 'USER';
}

export interface RequestWithActor {
    user?: AuthUserPayload;
}

/**
 * Extracts the learner from `req.user` (populated by the identity module's auth guard).
 *
 * The learner is never taken from the request body, the path or a query string: only the
 * session decides who is calling. A missing session is 401, a session of another role is 403.
 *
 * There is no `TRAINEE` login role: the login role of every `User` is `USER`, and `TRAINEE` is
 * only one of the four `User.resource` values (docs/architecture.md §4.2).
 */
export function requireLearnerActor(req: RequestWithActor): LearnerActor {
    const user = req.user;

    if (!user || !user.sub || !user.workspaceId || !user.role) {
        throw new UnauthorizedException('User authentication is required.');
    }

    if (user.role !== 'USER') {
        throw new ForbiddenException('Learner role is required.');
    }

    return {
        role: 'USER',
        userId: user.sub,
        workspaceId: user.workspaceId,
    };
}
