-- AlterTable
ALTER TABLE "User" ADD COLUMN     "billType" VARCHAR(100),
ADD COLUMN     "duration" VARCHAR(100),
ADD COLUMN     "experience" VARCHAR(100),
ADD COLUMN     "expertise" VARCHAR(200),
ADD COLUMN     "nonBilledSince" DATE,
ADD COLUMN     "notes" VARCHAR(2000),
ADD COLUMN     "sbu" VARCHAR(100);

-- CreateIndex
CREATE INDEX "User_workspaceId_resource_billType_idx" ON "User"("workspaceId", "resource", "billType");

-- CreateIndex
CREATE INDEX "User_workspaceId_resource_sbu_idx" ON "User"("workspaceId", "resource", "sbu");

