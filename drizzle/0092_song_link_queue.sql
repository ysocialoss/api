ALTER TABLE "songs" ADD COLUMN "links_retry_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "songs" ADD COLUMN "links_attempts" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
DROP INDEX "songs_links_source_idx";--> statement-breakpoint
CREATE INDEX "songs_links_queue_idx" ON "songs" USING btree ("links_retry_at") WHERE "songs"."links_source" = 'deezer';--> statement-breakpoint
CREATE TABLE "api_quotas" (
	"name" text PRIMARY KEY NOT NULL,
	"available_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
INSERT INTO "api_quotas" ("name") VALUES ('songlink');
