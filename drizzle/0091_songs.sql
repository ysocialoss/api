CREATE TABLE "songs" (
	"id" bigint PRIMARY KEY NOT NULL,
	"title" text NOT NULL,
	"artist" text NOT NULL,
	"artist_id" bigint,
	"album" text,
	"album_id" bigint,
	"cover_md5" text,
	"duration" integer NOT NULL,
	"explicit" boolean DEFAULT false NOT NULL,
	"isrc" text,
	"release_date" date,
	"deezer_url" text NOT NULL,
	"preview_url" text,
	"preview_expires_at" timestamp with time zone,
	"links" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"links_source" text DEFAULT 'deezer' NOT NULL,
	"links_checked_at" timestamp with time zone,
	"fetched_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "songs_cover_check" CHECK ("songs"."cover_md5" IS NULL OR "songs"."cover_md5" ~ '^[a-f0-9]{32}$'),
	CONSTRAINT "songs_duration_check" CHECK ("songs"."duration" >= 0),
	CONSTRAINT "songs_links_source_check" CHECK ("songs"."links_source" IN ('deezer', 'songlink'))
);--> statement-breakpoint
CREATE INDEX "songs_links_source_idx" ON "songs" USING btree ("links_source","links_checked_at");--> statement-breakpoint
ALTER TABLE "posts" ADD COLUMN "song_id" bigint;--> statement-breakpoint
ALTER TABLE "post_drafts" ADD COLUMN "song_id" bigint;--> statement-breakpoint
ALTER TABLE "posts" ADD CONSTRAINT "posts_song_id_songs_id_fk" FOREIGN KEY ("song_id") REFERENCES "public"."songs"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "post_drafts" ADD CONSTRAINT "post_drafts_song_id_songs_id_fk" FOREIGN KEY ("song_id") REFERENCES "public"."songs"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "posts_song_idx" ON "posts" USING btree ("song_id") WHERE "posts"."song_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "post_drafts_song_idx" ON "post_drafts" USING btree ("song_id") WHERE "post_drafts"."song_id" IS NOT NULL;--> statement-breakpoint
ALTER TABLE "posts" DROP CONSTRAINT "posts_content_check";--> statement-breakpoint
ALTER TABLE "posts" ADD CONSTRAINT "posts_content_check" CHECK (char_length("posts"."content") <= 2000 AND ("posts"."content" ~ '[^[:space:]]' OR ("posts"."content" = '' AND ("posts"."gif" IS NOT NULL OR "posts"."poll" IS NOT NULL OR "posts"."voice" IS NOT NULL OR "posts"."song_id" IS NOT NULL OR cardinality("posts"."image_ids") > 0))));
