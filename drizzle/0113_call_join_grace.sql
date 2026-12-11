ALTER TABLE "voice_chats" ADD COLUMN "last_join_at" timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "dm_calls" ADD COLUMN "last_join_at" timestamp (3) with time zone;
