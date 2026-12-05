ALTER TABLE "auth_identities" ADD COLUMN "last_sign_in_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "auth_identities" ADD COLUMN "cns_status" text DEFAULT 'active' NOT NULL;--> statement-breakpoint
ALTER TABLE "auth_identities" ADD COLUMN "cns_restrictions" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "auth_identities" ADD COLUMN "cns_status_reason" text;--> statement-breakpoint
ALTER TABLE "auth_identities" ADD COLUMN "cns_status_automated" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "auth_identities" ADD COLUMN "cns_status_since" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "auth_identities" ADD COLUMN "cns_status_expires_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "auth_identities" ADD COLUMN "cns_status_updated_at" timestamp with time zone;--> statement-breakpoint
CREATE TABLE "cns_webhook_events" (
	"event_id" text PRIMARY KEY NOT NULL,
	"type" text NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE INDEX "cns_webhook_events_received_idx" ON "cns_webhook_events" USING btree ("received_at");
