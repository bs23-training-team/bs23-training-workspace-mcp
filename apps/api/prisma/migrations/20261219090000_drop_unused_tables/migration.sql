-- Drops the tables and enums the pilot no longer uses (dead code removed in #25).
-- THIS DROPS DATA ON PURPOSE: the pilot holds demo data only.
-- Children first, no CASCADE. Dropping a table also drops its own foreign keys and indexes.
-- AiTaskKind.LESSON_QUIZ is kept on purpose (removing an enum value needs a type rebuild and the cancelled tasks' audit rows).

-- Lesson quiz
DROP TABLE "LessonQuizResponse";
DROP TABLE "LessonQuizAttempt";
DROP TABLE "LessonQuizOption";
DROP TABLE "LessonQuizQuestion";
DROP TABLE "LessonQuiz";

-- Course requests
DROP TABLE "CourseRequest";

-- Sector snapshots
DROP TABLE "SectorSnapshot";

-- Mail tracking (the identity MailService keeps no table)
DROP TABLE "MailAttempt";
DROP TABLE "MailDelivery";

-- Enums used only by the tables above
DROP TYPE "LessonQuizAttemptStatus";
DROP TYPE "LessonQuizQuestionType";
DROP TYPE "CourseRequestStatus";
DROP TYPE "MailStatus";
DROP TYPE "MailPurpose";
