-- CreateTable
CREATE TABLE "AuthRateLimitBucket" (
    "key" TEXT NOT NULL,
    "count" INTEGER NOT NULL,
    "resetAt" TIMESTAMPTZ(3) NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AuthRateLimitBucket_pkey" PRIMARY KEY ("key")
);

-- CreateIndex
CREATE INDEX "AuthRateLimitBucket_resetAt_idx" ON "AuthRateLimitBucket"("resetAt");

-- A counter always holds at least the hit that created it: the store inserts 1, restarts at 1 and only adds.
ALTER TABLE "AuthRateLimitBucket" ADD CONSTRAINT chk_authratelimitbucket_count CHECK ("count" >= 1);
