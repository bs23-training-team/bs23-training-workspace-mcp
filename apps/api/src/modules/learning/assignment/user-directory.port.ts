import { Injectable } from '@nestjs/common';

import { PrismaService } from '../../../prisma/prisma.service.js';

/**
 * The user E05 needs to see to decide whether a submission belongs to the PM's workspace.
 *
 * ## What it is
 *
 * One trainee, found by id inside one workspace. Nothing else: E05 never needs a user's name,
 * their email or their position, and it does not read them.
 *
 * ## Why this port exists
 *
 * The `User` table is owned by identity and directory (E01, E02). E05 reads it for exactly one
 * question: *is this trainee in the PM's workspace?* Every PM of a workspace may grade and
 * approve the work of every trainee of it, so the workspace is the whole scope.
 *
 * Reading it through a port, rather than injecting `PrismaService` into the assignment service,
 * keeps two things true:
 *
 * - the assignment service stays testable without a database, like the rest of E05's workflow;
 * - the one place that knows the `User` table's shape is one file.
 *
 * It follows the same pattern as the lesson-content port next door (`content/lesson-content.port.ts`):
 * a token, a port, and an implementation that reads the real table.
 */

/**
 * The port through which E05 reaches the `User` table.
 */
export interface UserDirectoryPort {
    /**
     * The trainee, or null when there is no such trainee in the workspace.
     *
     * A `null` means "not there": a user of another workspace, or a user that does not exist.
     * It does not throw, because the caller wants to tell "no such trainee" from "the database
     * is down".
     */
    findUserInWorkspace(workspaceId: string, userId: string): Promise<WorkspaceUser | null>;
}

/** A trainee of a workspace. */
export interface WorkspaceUser {
    /** The trainee's own id. */
    userId: string;
}

/** A trainee as the in-memory directory holds them. */
export interface RegisteredUser extends WorkspaceUser {
    /** The workspace the trainee belongs to. */
    workspaceId: string;
}

/** The token the user directory is bound to. */
export const USER_DIRECTORY_PORT = Symbol('E05_USER_DIRECTORY_PORT');

/**
 * The user directory that reads the real `User` table.
 *
 * It reads only the `userId` column. The lookup is scoped to the workspace, so a user of
 * another workspace is not found — the same rule the directory module applies, and the same
 * rule the in-memory lesson content applies.
 */
@Injectable()
export class PrismaUserDirectory implements UserDirectoryPort {
    constructor(private readonly prisma: PrismaService) {}

    async findUserInWorkspace(workspaceId: string, userId: string): Promise<WorkspaceUser | null> {
        const user = await this.prisma.user.findFirst({
            where: { userId, workspaceId },
            select: { userId: true },
        });

        return user ? { userId: user.userId } : null;
    }
}

/**
 * The user directory that runs in a test, with no database.
 *
 * It holds the trainees a test sets up and answers the same way the Prisma-backed one does: a
 * trainee of another workspace is not found.
 */
@Injectable()
export class InMemoryUserDirectory implements UserDirectoryPort {
    private readonly users = new Map<string, RegisteredUser>();

    /** Register a trainee of a workspace. A test uses it to set up who is where. */
    registerUser(user: RegisteredUser): void {
        this.users.set(user.userId, user);
    }

    async findUserInWorkspace(workspaceId: string, userId: string): Promise<WorkspaceUser | null> {
        const user = this.users.get(userId);

        // A trainee of another workspace is not found here, not merely refused.
        if (!user || user.workspaceId !== workspaceId) {
            return null;
        }

        return { userId: user.userId };
    }
}
