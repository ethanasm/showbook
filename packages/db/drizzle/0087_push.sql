CREATE TABLE "push_devices" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "user_id" text NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "installation_id" uuid NOT NULL,
  "token" text,
  "sandbox" boolean DEFAULT false NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE UNIQUE INDEX "push_devices_installation_uq" ON "push_devices" ("installation_id");--> statement-breakpoint
CREATE UNIQUE INDEX "push_devices_token_uq" ON "push_devices" ("token");--> statement-breakpoint
CREATE INDEX "push_devices_user_idx" ON "push_devices" ("user_id");--> statement-breakpoint
CREATE TABLE "push_notifications" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "user_id" text NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "show_id" uuid NOT NULL REFERENCES "shows"("id") ON DELETE CASCADE,
  "kind" text NOT NULL,
  "dedupe_key" text NOT NULL,
  "performance_id" uuid REFERENCES "performances"("id") ON DELETE CASCADE,
  "performance_revision" integer,
  "send_at" timestamp with time zone NOT NULL,
  "expires_at" timestamp with time zone NOT NULL,
  "status" text DEFAULT 'pending' NOT NULL,
  "reason" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "finished_at" timestamp with time zone,
  CONSTRAINT "push_notifications_kind_check" CHECK ("kind" IN ('sale_soon', 'show_changed', 'show_cancelled')),
  CONSTRAINT "push_notifications_status_check" CHECK ("status" IN ('pending', 'done', 'skipped'))
);--> statement-breakpoint
CREATE UNIQUE INDEX "push_notifications_dedupe_uq" ON "push_notifications" ("user_id", "dedupe_key");--> statement-breakpoint
CREATE INDEX "push_notifications_due_idx" ON "push_notifications" ("send_at") WHERE "status" = 'pending';--> statement-breakpoint
CREATE INDEX "push_notifications_show_idx" ON "push_notifications" ("show_id");--> statement-breakpoint
CREATE INDEX "push_notifications_performance_idx" ON "push_notifications" ("performance_id");--> statement-breakpoint
CREATE TABLE "push_deliveries" (
  "notification_id" uuid NOT NULL REFERENCES "push_notifications"("id") ON DELETE CASCADE,
  "device_id" uuid NOT NULL REFERENCES "push_devices"("id") ON DELETE CASCADE,
  "status" text NOT NULL,
  "attempts" integer DEFAULT 1 NOT NULL,
  "next_attempt_at" timestamp with time zone NOT NULL,
  "reason" text,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "push_deliveries_pkey" PRIMARY KEY ("notification_id", "device_id"),
  CONSTRAINT "push_deliveries_status_check" CHECK ("status" IN ('sending', 'retry', 'accepted', 'failed'))
);--> statement-breakpoint
CREATE INDEX "push_deliveries_device_idx" ON "push_deliveries" ("device_id");
