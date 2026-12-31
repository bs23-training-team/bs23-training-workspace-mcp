-- AlterEnum
ALTER TYPE "AiTaskKind" ADD VALUE 'COURSE_OUTLINE';
ALTER TYPE "AiTaskKind" ADD VALUE 'COURSE_LESSON';

-- CreateEnum
CREATE TYPE "AiCourseDraftStatus" AS ENUM ('OUTLINING', 'WRITING', 'ASSEMBLING', 'DONE');

-- CreateEnum
CREATE TYPE "AiCourseLessonDraftStatus" AS ENUM ('WRITING', 'READY');

-- CreateTable
CREATE TABLE "AiCourseDraft" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "requestedByPmId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "courseId" TEXT NOT NULL,
    "status" "AiCourseDraftStatus" NOT NULL DEFAULT 'OUTLINING',
    "moduleCount" INTEGER NOT NULL,
    "lessonsPerModule" INTEGER NOT NULL,
    "outline" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AiCourseDraft_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AiCourseLessonDraft" (
    "id" TEXT NOT NULL,
    "draftId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "moduleIndex" INTEGER NOT NULL,
    "lessonIndex" INTEGER NOT NULL,
    "title" TEXT NOT NULL,
    "status" "AiCourseLessonDraftStatus" NOT NULL DEFAULT 'WRITING',
    "filePath" TEXT,
    "references" JSONB,
    "codeExamples" JSONB,

    CONSTRAINT "AiCourseLessonDraft_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "AiCourseDraft_workspaceId_createdAt_idx" ON "AiCourseDraft"("workspaceId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "AiCourseDraft_one_open_title_key" ON "AiCourseDraft"("workspaceId", lower("title")) WHERE "status" <> 'DONE';

-- CreateIndex
CREATE INDEX "AiCourseLessonDraft_workspaceId_idx" ON "AiCourseLessonDraft"("workspaceId");

-- CreateIndex
CREATE UNIQUE INDEX "AiCourseLessonDraft_draftId_moduleIndex_lessonIndex_key" ON "AiCourseLessonDraft"("draftId", "moduleIndex", "lessonIndex");

-- AddForeignKey
ALTER TABLE "AiCourseDraft" ADD CONSTRAINT "AiCourseDraft_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AiCourseDraft" ADD CONSTRAINT "AiCourseDraft_requestedByPmId_fkey" FOREIGN KEY ("requestedByPmId") REFERENCES "Pm"("pmId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AiCourseLessonDraft" ADD CONSTRAINT "AiCourseLessonDraft_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AiCourseLessonDraft" ADD CONSTRAINT "AiCourseLessonDraft_draftId_fkey" FOREIGN KEY ("draftId") REFERENCES "AiCourseDraft"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
