-- Duration (Days) of a Central R&D user is now calculated from "nonBilledSince" and is never stored,
-- so the text column "duration" (added by 20261230075907_add_user_central_rnd_details) is dropped.
-- Safety check: stop, and change nothing, if any user still has a stored duration.
DO $$ BEGIN IF EXISTS (SELECT 1 FROM "User" WHERE "duration" IS NOT NULL) THEN RAISE EXCEPTION 'User.duration has values; move them before dropping the column'; END IF; END $$;

-- AlterTable
ALTER TABLE "User" ADD COLUMN "plannedStatus" VARCHAR(100);

-- AlterTable
ALTER TABLE "User" DROP COLUMN "duration";
