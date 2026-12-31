-- AlterEnum
ALTER TYPE "AiTaskKind" ADD VALUE 'COURSE_ASSESSMENT';

-- AlterTable
ALTER TABLE "Course" ADD COLUMN "finalAssessment" JSONB,
ADD COLUMN "finalAssessmentDurationMin" INTEGER;

-- AlterTable
ALTER TABLE "FinalAssessment" ADD COLUMN "courseId" TEXT;

-- AddForeignKey
ALTER TABLE "FinalAssessment" ADD CONSTRAINT "FinalAssessment_courseId_fkey" FOREIGN KEY ("courseId") REFERENCES "Course"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- CHECK constraints (Prisma cannot express them in the schema)
ALTER TABLE "Course" ADD CONSTRAINT "Course_finalAssessmentDurationMin_check" CHECK ("finalAssessmentDurationMin" IS NULL OR "finalAssessmentDurationMin" BETWEEN 5 AND 240);
ALTER TABLE "FinalAssessment" DROP CONSTRAINT "FinalAssessment_period_check";
ALTER TABLE "FinalAssessment" ADD CONSTRAINT "FinalAssessment_period_check" CHECK ("period" IN ('WEEKLY', 'MONTHLY', 'COURSE'));
ALTER TABLE "FinalAssessment" ADD CONSTRAINT "FinalAssessment_course_period_check" CHECK (("period" = 'COURSE') = ("courseId" IS NOT NULL));

-- One final assessment per user and course (Prisma cannot express a partial index)
CREATE UNIQUE INDEX "FinalAssessment_user_course_key" ON "FinalAssessment"("userId", "courseId") WHERE "courseId" IS NOT NULL;
