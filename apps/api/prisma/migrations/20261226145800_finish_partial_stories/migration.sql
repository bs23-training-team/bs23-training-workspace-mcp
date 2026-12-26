-- Finishes the 11 partial stories (E11): the parts that could never show data are dropped, and the
-- streak milestone XP source is added. Nothing here cascades: every foreign key is dropped by name.
--
-- Dropped tables (nothing writes them any more): Attempt, Response, QuestionSet, Rubric, IntegrityEvent
-- (the old course quiz tables), DsMeeting (the meeting banner), ReportFile (the PDF record), OutboxEvent.
-- Dropped columns: Course.isApproved, XpEvent.attemptId, BadgeAward.attemptId, CompletionEvent.attemptId,
-- Question.questionSetId. Dropped enum types: AttemptStatus, IntegrityEventType, OutboxStatus,
-- QuestionSetSource, QuestionSetType, SubmitReason and the unused Sector.
--
-- WARNING: this drops data. Take a Neon restore point first, and run the row counts in the PR first.

-- The CHECK constraints that name a column of a dropped table go before the table does. No CHECK
-- constraint of a table that stays names a dropped column (checked in pg_constraint).
ALTER TABLE "QuestionSet" DROP CONSTRAINT IF EXISTS chk_qset_limit;
ALTER TABLE "Attempt" DROP CONSTRAINT IF EXISTS chk_attempt_score;
ALTER TABLE "DsMeeting" DROP CONSTRAINT IF EXISTS chk_dsmeeting_teamslink_https;

-- AlterEnum
ALTER TYPE "XpSource" ADD VALUE 'STREAK_MILESTONE';

-- DropForeignKey
ALTER TABLE "Attempt" DROP CONSTRAINT "Attempt_questionSetId_fkey";

-- DropForeignKey
ALTER TABLE "Attempt" DROP CONSTRAINT "Attempt_userId_fkey";

-- DropForeignKey
ALTER TABLE "Attempt" DROP CONSTRAINT "Attempt_workspaceId_fkey";

-- DropForeignKey
ALTER TABLE "BadgeAward" DROP CONSTRAINT "BadgeAward_attemptId_fkey";

-- DropForeignKey
ALTER TABLE "CompletionEvent" DROP CONSTRAINT "CompletionEvent_attemptId_fkey";

-- DropForeignKey
ALTER TABLE "DsMeeting" DROP CONSTRAINT "DsMeeting_createdById_fkey";

-- DropForeignKey
ALTER TABLE "DsMeeting" DROP CONSTRAINT "DsMeeting_teamId_fkey";

-- DropForeignKey
ALTER TABLE "DsMeeting" DROP CONSTRAINT "DsMeeting_workspaceId_fkey";

-- DropForeignKey
ALTER TABLE "IntegrityEvent" DROP CONSTRAINT "IntegrityEvent_attemptId_fkey";

-- DropForeignKey
ALTER TABLE "IntegrityEvent" DROP CONSTRAINT "IntegrityEvent_workspaceId_fkey";

-- DropForeignKey
ALTER TABLE "OutboxEvent" DROP CONSTRAINT "OutboxEvent_workspaceId_fkey";

-- DropForeignKey
ALTER TABLE "Question" DROP CONSTRAINT "Question_questionSetId_fkey";

-- DropForeignKey
ALTER TABLE "QuestionSet" DROP CONSTRAINT "QuestionSet_approvedById_fkey";

-- DropForeignKey
ALTER TABLE "QuestionSet" DROP CONSTRAINT "QuestionSet_courseId_fkey";

-- DropForeignKey
ALTER TABLE "QuestionSet" DROP CONSTRAINT "QuestionSet_moduleId_fkey";

-- DropForeignKey
ALTER TABLE "QuestionSet" DROP CONSTRAINT "QuestionSet_workspaceId_fkey";

-- DropForeignKey
ALTER TABLE "ReportFile" DROP CONSTRAINT "ReportFile_generatedById_fkey";

-- DropForeignKey
ALTER TABLE "ReportFile" DROP CONSTRAINT "ReportFile_versionId_fkey";

-- DropForeignKey
ALTER TABLE "ReportFile" DROP CONSTRAINT "ReportFile_workspaceId_fkey";

-- DropForeignKey
ALTER TABLE "Response" DROP CONSTRAINT "Response_attemptId_fkey";

-- DropForeignKey
ALTER TABLE "Response" DROP CONSTRAINT "Response_questionId_fkey";

-- DropForeignKey
ALTER TABLE "Response" DROP CONSTRAINT "Response_selectedOptionId_fkey";

-- DropForeignKey
ALTER TABLE "Response" DROP CONSTRAINT "Response_workspaceId_fkey";

-- DropForeignKey
ALTER TABLE "Rubric" DROP CONSTRAINT "Rubric_questionSetId_fkey";

-- DropForeignKey
ALTER TABLE "Rubric" DROP CONSTRAINT "Rubric_workspaceId_fkey";

-- DropForeignKey
ALTER TABLE "XpEvent" DROP CONSTRAINT "XpEvent_attemptId_fkey";

-- DropIndex
DROP INDEX "Question_questionSetId_idx";

-- AlterTable
ALTER TABLE "BadgeAward" DROP COLUMN "attemptId";

-- AlterTable
ALTER TABLE "CompletionEvent" DROP COLUMN "attemptId";

-- AlterTable
ALTER TABLE "Course" DROP COLUMN "isApproved";

-- AlterTable
ALTER TABLE "Question" DROP COLUMN "questionSetId";

-- AlterTable
ALTER TABLE "XpEvent" DROP COLUMN "attemptId";

-- DropTable
DROP TABLE "Attempt";

-- DropTable
DROP TABLE "DsMeeting";

-- DropTable
DROP TABLE "IntegrityEvent";

-- DropTable
DROP TABLE "OutboxEvent";

-- DropTable
DROP TABLE "QuestionSet";

-- DropTable
DROP TABLE "ReportFile";

-- DropTable
DROP TABLE "Response";

-- DropTable
DROP TABLE "Rubric";

-- DropEnum
DROP TYPE "AttemptStatus";

-- DropEnum
DROP TYPE "IntegrityEventType";

-- DropEnum
DROP TYPE "OutboxStatus";

-- DropEnum
DROP TYPE "QuestionSetSource";

-- DropEnum
DROP TYPE "QuestionSetType";

-- DropEnum
DROP TYPE "Sector";

-- DropEnum
DROP TYPE "SubmitReason";

