-- Per-user performer name overrides ("aliases").
--
-- Renaming an artist used to mutate the shared `performers.name`, so one
-- user's edit was visible to every other user who had that performer (the
-- rename only required a stake — a follow or a show — which any user can
-- acquire). Instead, a rename now writes a row here, keyed by
-- (user_id, performer_id), and read paths COALESCE the override over the
-- canonical `performers.name` for the requesting user only (see
-- packages/api/src/performer-names.ts). The canonical name stays the shared
-- baseline set by ingestion / admin. Mirrors `user_venue_names` (0060).
--
-- Both FKs cascade: deleting a user drops their aliases, and removing an
-- unreferenced performer takes its aliases with it. The composite PK serves
-- the (user_id, performer_id IN (...)) lookup; the index on performer_id is
-- for the cascade when a performer is deleted.
--
-- No backfill: past global renames can't be attributed to a user, so the
-- current performers.name becomes the shared baseline everyone sees.
CREATE TABLE "user_performer_names" (
	"user_id" text NOT NULL,
	"performer_id" uuid NOT NULL,
	"custom_name" text NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "user_performer_names_user_id_performer_id_pk" PRIMARY KEY("user_id","performer_id")
);
--> statement-breakpoint
ALTER TABLE "user_performer_names" ADD CONSTRAINT "user_performer_names_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_performer_names" ADD CONSTRAINT "user_performer_names_performer_id_performers_id_fk" FOREIGN KEY ("performer_id") REFERENCES "public"."performers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "user_performer_names_performer_idx"
  ON "user_performer_names" ("performer_id");
