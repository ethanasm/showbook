-- Operator-controlled access per account.
--
-- approved: false cuts the account off on its next request. Defaults to
-- true: the admission gate (SHOWBOOK_MAX_USERS) decides who gets an account,
-- and this flag is how the operator takes one away again.
--
-- gmail_enabled / spotify_enabled: per-user switches for the two features
-- whose upstream platforms cap the number of people who may authorize the
-- app.
--
-- Spotify development mode allows 5 users, so a new account starts with
-- Spotify off and the operator turns it on per account.
--
-- Google allows 100 users of the restricted gmail.readonly scope until the
-- app passes restricted-scope verification. SHOWBOOK_MAX_USERS defaults to
-- 25, well under that, so a new account starts with Gmail on. The switch is
-- there so the operator can turn it off for one account.
--
-- Backfill: an account that has connected Spotify keeps it, so nobody
-- loses a working connection. Accounts that never connected stay off and
-- do not take one of the 5 slots.
ALTER TABLE "users" ADD COLUMN "approved" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "gmail_enabled" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "spotify_enabled" boolean DEFAULT false NOT NULL;--> statement-breakpoint
UPDATE "users" SET "spotify_enabled" = true WHERE "id" IN (SELECT "user_id" FROM "user_spotify_tokens");
