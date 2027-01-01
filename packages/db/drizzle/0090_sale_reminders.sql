CREATE TABLE "sale_reminders" (
  "show_id" uuid NOT NULL REFERENCES "shows"("id") ON DELETE CASCADE,
  "sale_id" uuid NOT NULL REFERENCES "performance_sales"("id") ON DELETE CASCADE,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "sale_reminders_pkey" PRIMARY KEY ("show_id", "sale_id")
);--> statement-breakpoint
CREATE INDEX "sale_reminders_sale_idx" ON "sale_reminders" ("sale_id");
