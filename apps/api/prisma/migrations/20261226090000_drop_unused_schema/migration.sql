-- Deletes the cancelled lesson quiz tasks, then drops the schema nothing reads or writes any more (E11 decision, PR "finish the pilot cleanup").
--
-- Sprint task owner and category: the TaskOwner table, the enums TaskCategory and TaskVerification, and the SprintTask
-- columns category, ownerId, verification, ownerRequestedAt, ownerRepliedAt, ownerReplyById and pendingAlertSentAt,
-- with their foreign keys, indexes and the two CHECK constraints from 20261127100000_e06_sprint_schema_fixes.
-- Unused columns: Attempt.finalisedById and finalisedAt, Response.aiScore, aiRationale and pmScore,
-- BadgeAward.projectUrl and projectReviewed.
-- Unused enum values: AiTaskKind LESSON_QUIZ; OutboxStatus PROCESSING; QuestionSetType FULL_TOPIC; AttemptStatus
-- PROVISIONAL; SubmitReason OFFLINE; IntegrityEventType COPY_BLOCKED, CONTEXT_MENU_BLOCKED and OFFLINE; ProctorRule
-- FULLSCREEN_EXIT, COPY_PASTE, RIGHT_CLICK, PAGE_RELOAD, WINDOW_BLUR, COPY, CUT and PASTE; AssignmentSource TEAM and REQUEST.
--
-- Cancelled lesson quiz tasks (E11 decision): the migration 20261214090000_cancel_lesson_quiz_tasks cancelled the open
-- LESSON_QUIZ tasks but kept the rows. They are deleted here, events first, because AiTaskEvent.taskId is the only foreign key
-- that points at AiTask (RESTRICT). AiQuestionBatch.taskId has no foreign key and only holds QUESTION_SET task ids. A LESSON_QUIZ
-- task with any other status (QUEUED, CLAIMED, DONE, FAILED) is NOT deleted, so the AiTaskKind rebuild below fails on it: the
-- migration stops, no schema change below is made, and only the two deletes above are saved (they were going to run anyway).
--
-- Run the "Before merge" SQL of the PR first: an enum value that a row still holds makes its AlterEnum below fail,
-- and a column that holds data loses it. No foreign key here cascades a delete.

-- DeleteCancelledLessonQuizTasks
DELETE FROM "AiTaskEvent"
WHERE "taskId" IN (SELECT "id" FROM "AiTask" WHERE "kind" = 'LESSON_QUIZ' AND "status" = 'CANCELLED');

DELETE FROM "AiTask"
WHERE "kind" = 'LESSON_QUIZ' AND "status" = 'CANCELLED';

-- AlterEnum
BEGIN;
CREATE TYPE "AiTaskKind_new" AS ENUM ('QUESTION_SET', 'PROGRESS_REPORT', 'PROGRESS_QUESTIONS', 'ASSESSMENT_GRADING', 'COURSE_SUGGESTIONS', 'COURSE_OUTLINE', 'COURSE_LESSON', 'COURSE_ASSESSMENT');
ALTER TABLE "AiTask" ALTER COLUMN "kind" TYPE "AiTaskKind_new" USING ("kind"::text::"AiTaskKind_new");
ALTER TYPE "AiTaskKind" RENAME TO "AiTaskKind_old";
ALTER TYPE "AiTaskKind_new" RENAME TO "AiTaskKind";
DROP TYPE "public"."AiTaskKind_old";
COMMIT;

-- AlterEnum
BEGIN;
CREATE TYPE "AssignmentSource_new" AS ENUM ('DIRECT');
ALTER TABLE "public"."CourseAssignment" ALTER COLUMN "source" DROP DEFAULT;
ALTER TABLE "CourseAssignment" ALTER COLUMN "source" TYPE "AssignmentSource_new" USING ("source"::text::"AssignmentSource_new");
ALTER TYPE "AssignmentSource" RENAME TO "AssignmentSource_old";
ALTER TYPE "AssignmentSource_new" RENAME TO "AssignmentSource";
DROP TYPE "public"."AssignmentSource_old";
ALTER TABLE "CourseAssignment" ALTER COLUMN "source" SET DEFAULT 'DIRECT';
COMMIT;

-- AlterEnum
BEGIN;
CREATE TYPE "AttemptStatus_new" AS ENUM ('FINAL', 'PENDING_OFFLINE');
ALTER TABLE "Attempt" ALTER COLUMN "status" TYPE "AttemptStatus_new" USING ("status"::text::"AttemptStatus_new");
ALTER TYPE "AttemptStatus" RENAME TO "AttemptStatus_old";
ALTER TYPE "AttemptStatus_new" RENAME TO "AttemptStatus";
DROP TYPE "public"."AttemptStatus_old";
COMMIT;

-- AlterEnum
BEGIN;
CREATE TYPE "IntegrityEventType_new" AS ENUM ('TAB_HIDDEN');
ALTER TABLE "IntegrityEvent" ALTER COLUMN "type" TYPE "IntegrityEventType_new" USING ("type"::text::"IntegrityEventType_new");
ALTER TYPE "IntegrityEventType" RENAME TO "IntegrityEventType_old";
ALTER TYPE "IntegrityEventType_new" RENAME TO "IntegrityEventType";
DROP TYPE "public"."IntegrityEventType_old";
COMMIT;

-- AlterEnum
BEGIN;
CREATE TYPE "OutboxStatus_new" AS ENUM ('PENDING', 'DONE', 'FAILED');
ALTER TABLE "public"."OutboxEvent" ALTER COLUMN "status" DROP DEFAULT;
ALTER TABLE "OutboxEvent" ALTER COLUMN "status" TYPE "OutboxStatus_new" USING ("status"::text::"OutboxStatus_new");
ALTER TYPE "OutboxStatus" RENAME TO "OutboxStatus_old";
ALTER TYPE "OutboxStatus_new" RENAME TO "OutboxStatus";
DROP TYPE "public"."OutboxStatus_old";
ALTER TABLE "OutboxEvent" ALTER COLUMN "status" SET DEFAULT 'PENDING';
COMMIT;

-- AlterEnum
BEGIN;
CREATE TYPE "ProctorRule_new" AS ENUM ('AWAY', 'QUESTION_COPY', 'ANSWER_PASTE', 'TAB_HIDDEN');
ALTER TABLE "ProctoringViolation" ALTER COLUMN "rule" TYPE "ProctorRule_new" USING ("rule"::text::"ProctorRule_new");
ALTER TYPE "ProctorRule" RENAME TO "ProctorRule_old";
ALTER TYPE "ProctorRule_new" RENAME TO "ProctorRule";
DROP TYPE "public"."ProctorRule_old";
COMMIT;

-- AlterEnum
BEGIN;
CREATE TYPE "QuestionSetType_new" AS ENUM ('SUBTOPIC', 'COURSE_FINAL');
ALTER TABLE "QuestionSet" ALTER COLUMN "type" TYPE "QuestionSetType_new" USING ("type"::text::"QuestionSetType_new");
ALTER TYPE "QuestionSetType" RENAME TO "QuestionSetType_old";
ALTER TYPE "QuestionSetType_new" RENAME TO "QuestionSetType";
DROP TYPE "public"."QuestionSetType_old";
COMMIT;

-- AlterEnum
BEGIN;
CREATE TYPE "SubmitReason_new" AS ENUM ('SUBMITTED', 'TIME_UP', 'TAB_HIDDEN');
ALTER TABLE "Attempt" ALTER COLUMN "submitReason" TYPE "SubmitReason_new" USING ("submitReason"::text::"SubmitReason_new");
ALTER TYPE "SubmitReason" RENAME TO "SubmitReason_old";
ALTER TYPE "SubmitReason_new" RENAME TO "SubmitReason";
DROP TYPE "public"."SubmitReason_old";
COMMIT;

-- DropCheck: both constraints name SprintTask columns that are dropped below.
ALTER TABLE "SprintTask" DROP CONSTRAINT IF EXISTS chk_task_category_iff_owner;
ALTER TABLE "SprintTask" DROP CONSTRAINT IF EXISTS chk_task_reply_state;

-- DropForeignKey
ALTER TABLE "Attempt" DROP CONSTRAINT "Attempt_finalisedById_fkey";

-- DropForeignKey
ALTER TABLE "SprintTask" DROP CONSTRAINT "SprintTask_ownerId_fkey";

-- DropForeignKey
ALTER TABLE "SprintTask" DROP CONSTRAINT "SprintTask_ownerReplyById_fkey";

-- DropForeignKey
ALTER TABLE "TaskOwner" DROP CONSTRAINT "TaskOwner_workspaceId_fkey";

-- DropIndex
DROP INDEX "SprintTask_ownerId_idx";

-- DropIndex
DROP INDEX "SprintTask_verification_ownerRequestedAt_idx";

-- AlterTable
ALTER TABLE "Attempt" DROP COLUMN "finalisedAt",
DROP COLUMN "finalisedById";

-- AlterTable
ALTER TABLE "BadgeAward" DROP COLUMN "projectReviewed",
DROP COLUMN "projectUrl";

-- AlterTable
ALTER TABLE "Response" DROP COLUMN "aiRationale",
DROP COLUMN "aiScore",
DROP COLUMN "pmScore";

-- AlterTable
ALTER TABLE "SprintTask" DROP COLUMN "category",
DROP COLUMN "ownerId",
DROP COLUMN "ownerRepliedAt",
DROP COLUMN "ownerReplyById",
DROP COLUMN "ownerRequestedAt",
DROP COLUMN "pendingAlertSentAt",
DROP COLUMN "verification";

-- DropTable
DROP TABLE "TaskOwner";

-- DropEnum
DROP TYPE "TaskCategory";

-- DropEnum
DROP TYPE "TaskVerification";

