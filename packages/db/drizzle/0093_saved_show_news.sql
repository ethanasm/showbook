ALTER TABLE "email_imports" DROP CONSTRAINT "email_imports_status_check";--> statement-breakpoint
ALTER TABLE "email_imports" ADD CONSTRAINT "email_imports_status_check" CHECK ("status" IN ('pending', 'imported', 'dismissed', 'merged', 'update', 'update_saved', 'not_ticket', 'confirmation', 'confirmation_done', 'failed'));
