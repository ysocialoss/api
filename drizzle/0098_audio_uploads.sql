ALTER TABLE "voice_jobs" ADD COLUMN "kind" text DEFAULT 'voice' NOT NULL;--> statement-breakpoint
ALTER TABLE "voice_jobs" ADD COLUMN "name" text;--> statement-breakpoint
ALTER TABLE "voice_jobs" ADD CONSTRAINT "voice_jobs_kind_check" CHECK ("voice_jobs"."kind" in ('voice', 'audio'));
