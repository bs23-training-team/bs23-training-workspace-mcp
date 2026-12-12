-- Every course gets its final assessment written when the course is made. Queue the COURSE_ASSESSMENT task for the courses that
-- already exist: a course with at least one lesson, no question set yet, and no COURSE_ASSESSMENT task that is open (QUEUED or
-- CLAIMED, which the unique index "AiTask_one_active_per_target_key" would refuse anyway) or DONE.
WITH missing AS (
    SELECT c."id" AS "courseId", c."workspaceId"
    FROM "Course" c
    WHERE c."finalAssessment" IS NULL
      AND EXISTS (
          SELECT 1 FROM "CourseModule" m
          JOIN "LessonContent" l ON l."moduleId" = m."id"
          WHERE m."courseId" = c."id"
      )
      AND NOT EXISTS (
          SELECT 1 FROM "AiTask" t
          WHERE t."workspaceId" = c."workspaceId" AND t."kind" = 'COURSE_ASSESSMENT' AND t."targetId" = c."id"
            AND t."status" IN ('QUEUED', 'CLAIMED', 'DONE')
      )
),
queued AS (
    INSERT INTO "AiTask" ("id", "workspaceId", "kind", "targetId", "status", "attempts", "createdAt", "updatedAt")
    SELECT gen_random_uuid()::text, "workspaceId", 'COURSE_ASSESSMENT', "courseId", 'QUEUED', 0, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
    FROM missing
    RETURNING "id", "workspaceId"
)
INSERT INTO "AiTaskEvent" ("id", "workspaceId", "taskId", "action", "detail", "createdAt")
SELECT gen_random_uuid()::text, "workspaceId", "id", 'CREATED', '{"reason":"backfill"}'::jsonb, CURRENT_TIMESTAMP
FROM queued;
