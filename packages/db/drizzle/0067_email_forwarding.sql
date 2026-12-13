-- Ticket import by email forwarding.
--
-- email_forwarding_addresses: one row per user who turned forwarding on. The
-- token is the unguessable part of their private address. The row cascades
-- from users, so deleting an account disables its address.
--
-- email_imports: one row per forwarded message the inbound endpoint
-- processed. It never stores the email (no subject, sender or body). It keeps
-- a SHA-256 message key for dedup, the outcome, and the structured extraction
-- result while it waits for the user's review. Rows also count toward the
-- per-user daily cap on processed messages.
CREATE TABLE "email_forwarding_addresses" (
	"user_id" text PRIMARY KEY NOT NULL,
	"token" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"rotated_at" timestamp with time zone,
	CONSTRAINT "email_forwarding_addresses_token_unique" UNIQUE("token")
);
--> statement-breakpoint
CREATE TABLE "email_imports" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"message_key" text NOT NULL,
	"status" text NOT NULL,
	"ticket" jsonb,
	"confirmation" jsonb,
	"show_id" uuid,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	"resolved_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "email_forwarding_addresses" ADD CONSTRAINT "email_forwarding_addresses_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "email_imports" ADD CONSTRAINT "email_imports_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "email_imports" ADD CONSTRAINT "email_imports_show_id_shows_id_fk" FOREIGN KEY ("show_id") REFERENCES "public"."shows"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "email_imports" ADD CONSTRAINT "email_imports_status_check" CHECK ("status" IN ('pending', 'imported', 'dismissed', 'merged', 'not_ticket', 'confirmation', 'confirmation_done', 'failed'));--> statement-breakpoint
CREATE UNIQUE INDEX "email_imports_user_message_key_idx" ON "email_imports" USING btree ("user_id","message_key");--> statement-breakpoint
CREATE INDEX "email_imports_user_status_idx" ON "email_imports" USING btree ("user_id","status");--> statement-breakpoint
CREATE INDEX "email_imports_user_received_idx" ON "email_imports" USING btree ("user_id","received_at");
