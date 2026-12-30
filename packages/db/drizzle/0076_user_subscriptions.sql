-- Subscriptions, one row per user, store and sandbox flag. Empty while
-- BILLING_MODE is off (packages/api/src/subscription.ts).
CREATE TABLE "user_subscriptions" (
	"user_id" text NOT NULL REFERENCES "users"("id") ON DELETE cascade,
	"store" text NOT NULL,
	"sandbox" boolean NOT NULL,
	"product_id" text NOT NULL,
	"is_trial" boolean DEFAULT false NOT NULL,
	"period_started_at" timestamp with time zone NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"grace_until" timestamp with time zone,
	"will_renew" boolean DEFAULT true NOT NULL,
	"last_event_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "user_subscriptions_user_id_store_sandbox_pk" PRIMARY KEY("user_id","store","sandbox")
);
