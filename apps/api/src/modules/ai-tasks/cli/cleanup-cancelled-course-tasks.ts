/**
 * Operator command: one-time cleanup of cancelled course-writing tasks whose draft is already gone.
 *
 * Cancelling an outline or lesson task of a draft that is being written now deletes the task with the draft. Older cancels left the
 * task (and its events) behind. This removes those, and only those: CANCELLED COURSE_OUTLINE / COURSE_LESSON tasks whose draft or lesson
 * draft no longer exists. Cancelled COURSE_ASSESSMENT tasks are listed but never deleted. It does not start the API.
 *
 *   cd apps/api
 *   pnpm exec tsx src/modules/ai-tasks/cli/cleanup-cancelled-course-tasks.ts           # dry run: prints what it would delete
 *   pnpm exec tsx src/modules/ai-tasks/cli/cleanup-cancelled-course-tasks.ts --apply   # delete
 *
 * Without --apply it changes nothing. It prints which database it targets (never the credentials).
 */

import 'dotenv/config';
import { PrismaPg } from '@prisma/adapter-pg';

import { PrismaClient } from '../../../generated/prisma/client.js';
import type { PrismaService } from '../../../prisma/prisma.service.js';
import { applyCleanup, planCleanup } from '../cleanup-cancelled-course-tasks.js';

async function main() {
    const connectionString = process.env['DIRECT_URL'] ?? process.env['DATABASE_URL'];

    if (!connectionString) {
        throw new Error('DATABASE_URL is not set (apps/api/.env).');
    }

    const target = new URL(connectionString);
    console.log(`Target database: ${target.hostname}:${target.port || '5432'}${target.pathname}`);

    const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString }) }) as unknown as PrismaService;

    try {
        const plan = await planCleanup(prisma);
        const byKind = (kind: string) => plan.tasks.filter((task) => task.kind === kind).length;
        console.log(`Cancelled outline tasks whose draft is gone: ${byKind('COURSE_OUTLINE')}`);
        console.log(`Cancelled lesson tasks whose draft is gone:  ${byKind('COURSE_LESSON')}`);
        console.log(`Their events:                                ${plan.events}`);
        console.log(`Cancelled final-assessment tasks (kept):     ${plan.keptAssessmentTasks}`);
        for (const task of plan.tasks) console.log(`  would delete ${task.kind} ${task.id}`);

        if (!process.argv.includes('--apply')) {
            console.log('Nothing was changed. Run again with --apply to delete the tasks and events listed above.');
            return;
        }
        const done = await applyCleanup(prisma, plan);
        console.log(`Deleted ${done.tasks} task(s) and ${done.events} event(s).`);
    } finally {
        await prisma.$disconnect();
    }
}

main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : 'Failed.');
    process.exitCode = 1;
});
