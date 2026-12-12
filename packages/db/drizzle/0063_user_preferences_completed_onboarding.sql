-- Server-side record that the user finished the mobile first-run
-- wizard. The app used to keep this only in SecureStore, which every
-- sign-out wipes (including the "Session expired, sign in again" path),
-- so returning users kept landing back on the welcome screen. The app
-- now checks this column before showing the wizard and restores its
-- local flag from it.
--
-- Backfill: anyone who already has a show or a region has clearly been
-- through setup (on mobile or web), so mark them done rather than send
-- every existing user through the wizard once more.

ALTER TABLE "user_preferences"
  ADD COLUMN IF NOT EXISTS "completed_onboarding_at" timestamptz;
--> statement-breakpoint
INSERT INTO "user_preferences" ("user_id", "completed_onboarding_at")
SELECT u."id", now()
FROM "users" u
WHERE EXISTS (SELECT 1 FROM "shows" s WHERE s."user_id" = u."id")
   OR EXISTS (SELECT 1 FROM "user_regions" r WHERE r."user_id" = u."id")
ON CONFLICT ("user_id") DO UPDATE
  SET "completed_onboarding_at" = now()
  WHERE "user_preferences"."completed_onboarding_at" IS NULL;
