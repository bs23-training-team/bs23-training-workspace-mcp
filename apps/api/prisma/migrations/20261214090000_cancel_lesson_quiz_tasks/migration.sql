-- Lesson quizzes are replaced by one final assessment per course. Open LESSON_QUIZ tasks are cancelled so no agent works on them.
-- The enum value and the LessonQuiz tables stay (no drops); finished tasks and their history are untouched.
-- One CANCELLED event per cancelled task keeps the audit trail complete (no PM or token acted: it is a migration).
WITH cancelled AS (
    UPDATE "AiTask"
    SET "status" = 'CANCELLED', "updatedAt" = CURRENT_TIMESTAMP
    WHERE "kind" = 'LESSON_QUIZ' AND "status" IN ('QUEUED', 'CLAIMED')
    RETURNING "id", "workspaceId"
)
INSERT INTO "AiTaskEvent" ("id", "workspaceId", "taskId", "action", "detail", "createdAt")
SELECT gen_random_uuid()::text, "workspaceId", "id", 'CANCELLED', '{"reason":"lesson_quizzes_removed"}'::jsonb, CURRENT_TIMESTAMP
FROM cancelled;
