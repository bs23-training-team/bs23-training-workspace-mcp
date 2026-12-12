-- AlterEnum
-- A PM confirmed the grades of a course final assessment (the audit event of the PROGRESS_REPORT task, counts only).
ALTER TYPE "AiTaskEventAction" ADD VALUE 'REVIEWED';

-- AlterTable
ALTER TABLE "FinalAssessment" ADD COLUMN "agentReport" JSONB,
ADD COLUMN "reportConfirmedAt" TIMESTAMP(3),
ADD COLUMN "reportConfirmedById" TEXT;

-- AddForeignKey
ALTER TABLE "FinalAssessment" ADD CONSTRAINT "FinalAssessment_reportConfirmedById_fkey" FOREIGN KEY ("reportConfirmedById") REFERENCES "Pm"("pmId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- A course final that already has a report keeps it as the agent's draft and waits for a PM to confirm it, like a new one.
-- reportConfirmedAt stays NULL. Weekly and monthly Progress Checks are not touched.
UPDATE "FinalAssessment" SET "agentReport" = "report" WHERE "courseId" IS NOT NULL AND "report" IS NOT NULL;
