/*
  Warnings:

  - You are about to drop the `Appeal` table. If the table is not empty, all the data it contains will be lost.

*/
-- DropForeignKey
ALTER TABLE "Appeal" DROP CONSTRAINT "Appeal_attemptId_fkey";

-- DropForeignKey
ALTER TABLE "Appeal" DROP CONSTRAINT "Appeal_resolvedById_fkey";

-- DropForeignKey
ALTER TABLE "Appeal" DROP CONSTRAINT "Appeal_userId_fkey";

-- DropForeignKey
ALTER TABLE "Appeal" DROP CONSTRAINT "Appeal_workspaceId_fkey";

-- DropTable
DROP TABLE "Appeal";

-- DropEnum
DROP TYPE "AppealStatus";
