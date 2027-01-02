CREATE TYPE "public"."attendance" AS ENUM('missed', 'sold');
--> statement-breakpoint
ALTER TABLE "shows" ADD COLUMN "attendance" "attendance";
