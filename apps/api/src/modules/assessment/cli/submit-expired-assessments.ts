import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../../../prisma/prisma.service.js';
import { AiTaskService } from '../../ai-tasks/ai-task.service.js';
import { AiTaskHandlerRegistry } from '../../ai-tasks/ai-task-handler.registry.js';
import { NotificationsService } from '../../notifications/notifications.service.js';
import { ExpertiseResultsPipeline } from '../expertise-results-pipeline.js';
import { ExpertiseSkillResultsService } from '../expertise-skill-results.service.js';
import { ExpertiseSubmissionJob } from '../expertise-submission.job.js';
import { ExpertiseSubmissionService } from '../expertise-submission.service.js';

const prisma = new PrismaService(new ConfigService());
const skillResults = new ExpertiseSkillResultsService(prisma);
const aiTasks = new AiTaskService(prisma, new AiTaskHandlerRegistry(), new NotificationsService());
const job = new ExpertiseSubmissionJob(
  prisma,
  new ExpertiseSubmissionService(prisma, new ExpertiseResultsPipeline(prisma, skillResults, aiTasks)),
);
const shutdown = new AbortController();
const stop = () => shutdown.abort();
process.once('SIGINT', stop);
process.once('SIGTERM', stop);

try {
  if (process.argv.includes('--once')) {
    console.log(`Submitted ${await job.sweep()} expired assessment(s).`);
  } else {
    await job.run(shutdown.signal);
  }
} catch {
  console.error('Assessment submission worker failed.');
  process.exitCode = 1;
} finally {
  process.removeListener('SIGINT', stop);
  process.removeListener('SIGTERM', stop);
  await prisma.$disconnect();
}
