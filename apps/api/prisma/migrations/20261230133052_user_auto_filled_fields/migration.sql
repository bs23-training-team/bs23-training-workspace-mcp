-- A user upload may fill position, attendance mode or onboarding date with a default when the cell is empty or cannot be read.
-- "autoFilledFields" names the fields that got a default, so the screens can mark the user "Incomplete" until a PM saves Edit user.
-- Additive only: one new column with a default, so every existing user gets an empty list.

-- AlterTable
ALTER TABLE "User" ADD COLUMN "autoFilledFields" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];

-- The list may hold only these three field names (an empty list is allowed).
ALTER TABLE "User" ADD CONSTRAINT "chk_user_auto_filled_fields"
CHECK ("autoFilledFields" <@ ARRAY['position', 'attendanceMode', 'onboardDate']::TEXT[]);
