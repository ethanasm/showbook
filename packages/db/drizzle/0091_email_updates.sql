ALTER TABLE "email_imports" ADD COLUMN "update" jsonb;--> statement-breakpoint
ALTER TABLE "email_imports" DROP CONSTRAINT "email_imports_status_check";--> statement-breakpoint
ALTER TABLE "email_imports" ADD CONSTRAINT "email_imports_status_check" CHECK ("status" IN ('pending', 'imported', 'dismissed', 'merged', 'update', 'not_ticket', 'confirmation', 'confirmation_done', 'failed'));
