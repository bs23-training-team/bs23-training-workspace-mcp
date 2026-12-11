-- CreateEnum
CREATE TYPE "AiQuestionDraftStatus" AS ENUM ('WRITING', 'READY', 'USED');

-- AlterEnum
ALTER TYPE "AiTaskKind" ADD VALUE 'PROGRESS_QUESTIONS';

-- CreateTable
CREATE TABLE "AiQuestionDraft" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "requestedByPmId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "period" TEXT NOT NULL,
    "depth" TEXT NOT NULL,
    "types" JSONB NOT NULL,
    "instruction" TEXT,
    "setup" JSONB NOT NULL,
    "periodStart" DATE NOT NULL,
    "periodEnd" DATE NOT NULL,
    "assessmentDate" DATE NOT NULL,
    "count" INTEGER NOT NULL,
    "taskCount" INTEGER NOT NULL,
    "courseCount" INTEGER NOT NULL,
    "status" "AiQuestionDraftStatus" NOT NULL DEFAULT 'WRITING',
    "questions" JSONB,
    "durationMin" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AiQuestionDraft_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "AiQuestionDraft_workspaceId_createdAt_idx" ON "AiQuestionDraft"("workspaceId", "createdAt");

-- AddForeignKey
ALTER TABLE "AiQuestionDraft" ADD CONSTRAINT "AiQuestionDraft_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AiQuestionDraft" ADD CONSTRAINT "AiQuestionDraft_requestedByPmId_fkey" FOREIGN KEY ("requestedByPmId") REFERENCES "Pm"("pmId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AiQuestionDraft" ADD CONSTRAINT "AiQuestionDraft_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("userId") ON DELETE RESTRICT ON UPDATE CASCADE;

