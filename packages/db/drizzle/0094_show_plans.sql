CREATE TABLE "show_plans" (
  "show_id" uuid PRIMARY KEY NOT NULL REFERENCES "shows"("id") ON DELETE CASCADE,
  "for_date" date,
  "doors_time" time,
  "ends_time" time,
  "entrance" text,
  "entry_notes" text,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
