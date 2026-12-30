-- A failed payment ends access, so the row keeps when it failed instead of an
-- extended end date. Nothing has been sold yet, so there is nothing to convert.
ALTER TABLE "user_subscriptions" RENAME COLUMN "grace_until" TO "payment_failed_at";
