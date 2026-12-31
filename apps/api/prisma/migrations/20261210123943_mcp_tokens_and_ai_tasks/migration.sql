-- CreateEnum
CREATE TYPE "AiTaskKind" AS ENUM ('QUESTION_SET');

-- CreateEnum
CREATE TYPE "AiTaskStatus" AS ENUM ('QUEUED', 'CLAIMED', 'DONE', 'FAILED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "AiTaskEventAction" AS ENUM ('CREATED', 'CLAIMED', 'CONTEXT_READ', 'SAVED', 'REJECTED', 'FAILED', 'RECLAIMED', 'CANCELLED', 'REQUEUED');

-- CreateTable
CREATE TABLE "McpToken" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "pmId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "tokenPrefix" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "revokedAt" TIMESTAMP(3),
    "lastUsedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "McpToken_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AiTask" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "kind" "AiTaskKind" NOT NULL,
    "targetId" TEXT NOT NULL,
    "status" "AiTaskStatus" NOT NULL DEFAULT 'QUEUED',
    "claimedByPmId" TEXT,
    "claimedAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "lastError" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AiTask_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AiTaskEvent" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "taskId" TEXT NOT NULL,
    "pmId" TEXT,
    "tokenId" TEXT,
    "action" "AiTaskEventAction" NOT NULL,
    "detail" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AiTaskEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "McpToken_tokenHash_key" ON "McpToken"("tokenHash");

-- CreateIndex
CREATE INDEX "McpToken_pmId_revokedAt_idx" ON "McpToken"("pmId", "revokedAt");

-- CreateIndex
CREATE INDEX "AiTask_workspaceId_status_kind_createdAt_idx" ON "AiTask"("workspaceId", "status", "kind", "createdAt");

-- CreateIndex
CREATE INDEX "AiTask_workspaceId_targetId_idx" ON "AiTask"("workspaceId", "targetId");

-- CreateIndex
CREATE INDEX "AiTaskEvent_taskId_createdAt_idx" ON "AiTaskEvent"("taskId", "createdAt");

-- AddForeignKey
ALTER TABLE "McpToken" ADD CONSTRAINT "McpToken_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "McpToken" ADD CONSTRAINT "McpToken_pmId_fkey" FOREIGN KEY ("pmId") REFERENCES "Pm"("pmId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AiTask" ADD CONSTRAINT "AiTask_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AiTask" ADD CONSTRAINT "AiTask_claimedByPmId_fkey" FOREIGN KEY ("claimedByPmId") REFERENCES "Pm"("pmId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AiTaskEvent" ADD CONSTRAINT "AiTaskEvent_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AiTaskEvent" ADD CONSTRAINT "AiTaskEvent_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "AiTask"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- A target has at most one open task: a second QUEUED or CLAIMED task for the same
-- (workspaceId, kind, targetId) is refused; a new one is allowed once the first is DONE, FAILED or CANCELLED.
-- Prisma cannot express a partial index, so it is written by hand (see the "DB:" note on AiTask in schema.prisma).
CREATE UNIQUE INDEX "AiTask_one_active_per_target_key"
ON "AiTask" ("workspaceId", "kind", "targetId")
WHERE "status" IN ('QUEUED', 'CLAIMED');
