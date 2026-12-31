-- Skill Assessment time has no fixed maximum any more: the INTEGER column is the bound. Both checks keep NULL and require 1 or more.
ALTER TABLE "User" DROP CONSTRAINT chk_user_minutes;
ALTER TABLE "User" ADD CONSTRAINT chk_user_minutes CHECK ("skillAssessmentMinutes" IS NULL OR "skillAssessmentMinutes" >= 1);
ALTER TABLE "RetakeRequest" DROP CONSTRAINT chk_retake_minutes;
ALTER TABLE "RetakeRequest" ADD CONSTRAINT chk_retake_minutes CHECK ("minutes" IS NULL OR "minutes" >= 1);

-- Batches of a Skill Assessment question set that were accepted but not saved yet. Nothing here is a question until the whole set is complete.
-- taskId has no foreign key (like AiTask.targetId): the code deletes the rows when the task is done, failed or cancelled.
CREATE TABLE "AiQuestionBatch" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "taskId" TEXT NOT NULL,
    "batch" INTEGER NOT NULL,
    "questions" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AiQuestionBatch_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "AiQuestionBatch_batch_check" CHECK ("batch" >= 1)
);

CREATE UNIQUE INDEX "AiQuestionBatch_taskId_batch_key" ON "AiQuestionBatch"("taskId", "batch");
CREATE INDEX "AiQuestionBatch_workspaceId_idx" ON "AiQuestionBatch"("workspaceId");

ALTER TABLE "AiQuestionBatch" ADD CONSTRAINT "AiQuestionBatch_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
