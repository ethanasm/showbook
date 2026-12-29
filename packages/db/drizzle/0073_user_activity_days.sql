-- The days each user was active, for the `users.stats` log line. One row per
-- user per UTC day, written by the signed-in tRPC middleware.
CREATE TABLE "user_activity_days" (
	"user_id" text NOT NULL REFERENCES "users"("id") ON DELETE cascade,
	"day" date NOT NULL,
	CONSTRAINT "user_activity_days_pkey" PRIMARY KEY("user_id","day")
);--> statement-breakpoint
CREATE INDEX "user_activity_days_day_idx" ON "user_activity_days" ("day");--> statement-breakpoint
-- Query times for `db.stats` and `db.slow_query`. It counts only where the
-- server preloads the library (`command` in infra/docker-compose.prod.yml);
-- creating it works either way.
CREATE EXTENSION IF NOT EXISTS pg_stat_statements;
