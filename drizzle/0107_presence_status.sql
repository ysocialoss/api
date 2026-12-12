ALTER TABLE "users" ADD COLUMN "presence_status" text DEFAULT 'online' NOT NULL;--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_presence_status_check" CHECK ("users"."presence_status" in ('online', 'idle', 'dnd', 'offline'));
