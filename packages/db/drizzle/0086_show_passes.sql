CREATE TABLE "show_passes" (
  "user_id" text PRIMARY KEY NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "show_id" uuid REFERENCES "shows"("id") ON DELETE SET NULL,
  "claimed_at" timestamp with time zone,
  "last_day" date,
  "ticketed_at" timestamp with time zone,
  "restored_for" text
);--> statement-breakpoint
CREATE INDEX "show_passes_show_idx" ON "show_passes" ("show_id") WHERE "show_id" IS NOT NULL;--> statement-breakpoint
CREATE TABLE "show_pass_uses" (
  "user_id" text NOT NULL REFERENCES "show_passes"("user_id") ON DELETE CASCADE,
  "kind" text NOT NULL,
  "submission_key" text NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "show_pass_uses_pkey" PRIMARY KEY ("user_id", "kind", "submission_key"),
  CONSTRAINT "show_pass_uses_kind_check" CHECK ("kind" IN ('email', 'flyer'))
);
