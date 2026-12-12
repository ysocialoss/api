ALTER TABLE "users" ADD COLUMN "presence_seen_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "presence_away" boolean DEFAULT false NOT NULL;
