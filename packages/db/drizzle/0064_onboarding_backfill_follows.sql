-- 0063's backfill marked users with a show or a region as having
-- finished onboarding. Users who only follow venues or performers were
-- missed and would see the mobile wizard again. Same idempotent upsert,
-- keyed on follows.

INSERT INTO "user_preferences" ("user_id", "completed_onboarding_at")
SELECT u."id", now()
FROM "users" u
WHERE EXISTS (SELECT 1 FROM "user_venue_follows" vf WHERE vf."user_id" = u."id")
   OR EXISTS (SELECT 1 FROM "user_performer_follows" pf WHERE pf."user_id" = u."id")
ON CONFLICT ("user_id") DO UPDATE
  SET "completed_onboarding_at" = now()
  WHERE "user_preferences"."completed_onboarding_at" IS NULL;
