CREATE TYPE "public"."event_visibility" AS ENUM('draft', 'published', 'archived');--> statement-breakpoint
CREATE TYPE "public"."event_stage_kind" AS ENUM('info', 'submission', 'review', 'voting', 'results');--> statement-breakpoint
CREATE TYPE "public"."event_submission_status" AS ENUM('pending', 'approved', 'rejected', 'withdrawn');--> statement-breakpoint
CREATE TABLE "events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"slug" text NOT NULL,
	"title" text NOT NULL,
	"tagline" text DEFAULT '' NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"rules" text DEFAULT '' NOT NULL,
	"reward" text DEFAULT '' NOT NULL,
	"cover_asset_id" uuid,
	"cover_square_asset_id" uuid,
	"visibility" "event_visibility" DEFAULT 'draft' NOT NULL,
	"stage_override_id" uuid,
	"settings" jsonb NOT NULL,
	"fields" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"results_published_at" timestamp with time zone,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "events_slug_unique" UNIQUE("slug"),
	CONSTRAINT "events_slug_check" CHECK ("events"."slug" ~ '^[a-z0-9][a-z0-9-]{1,48}$'),
	CONSTRAINT "events_text_check" CHECK (char_length("events"."title") between 1 and 120 and char_length("events"."tagline") <= 200 and char_length("events"."description") <= 20000 and char_length("events"."rules") <= 20000 and char_length("events"."reward") <= 20000)
);--> statement-breakpoint
CREATE TABLE "event_stages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"event_id" uuid NOT NULL,
	"kind" "event_stage_kind" NOT NULL,
	"title" text NOT NULL,
	"blurb" text DEFAULT '' NOT NULL,
	"starts_at" timestamp with time zone NOT NULL,
	"ends_at" timestamp with time zone NOT NULL,
	CONSTRAINT "event_stages_range_check" CHECK ("event_stages"."ends_at" > "event_stages"."starts_at"),
	CONSTRAINT "event_stages_text_check" CHECK (char_length("event_stages"."title") between 1 and 80 and char_length("event_stages"."blurb") <= 500)
);--> statement-breakpoint
CREATE TABLE "event_assets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"event_id" uuid NOT NULL,
	"object_key" text NOT NULL,
	"width" integer NOT NULL,
	"height" integer NOT NULL,
	"blurhash" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "event_assets_object_key_unique" UNIQUE("object_key")
);--> statement-breakpoint
CREATE TABLE "event_submissions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"event_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"data" jsonb NOT NULL,
	"status" "event_submission_status" DEFAULT 'pending' NOT NULL,
	"review_note" text,
	"feedback" text,
	"reviewed_by" uuid,
	"reviewed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "event_submissions_notes_check" CHECK (char_length("event_submissions"."review_note") <= 2000 and char_length("event_submissions"."feedback") <= 1000)
);--> statement-breakpoint
CREATE TABLE "event_submission_images" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"event_id" uuid NOT NULL,
	"uploader_id" uuid NOT NULL,
	"submission_id" uuid,
	"object_key" text NOT NULL,
	"width" integer NOT NULL,
	"height" integer NOT NULL,
	"blurhash" text,
	"expires_at" timestamp with time zone NOT NULL,
	CONSTRAINT "event_submission_images_object_key_unique" UNIQUE("object_key")
);--> statement-breakpoint
CREATE TABLE "event_votes" (
	"submission_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"event_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "event_votes_submission_id_user_id_pk" PRIMARY KEY("submission_id","user_id")
);--> statement-breakpoint
CREATE TABLE "event_results" (
	"event_id" uuid NOT NULL,
	"submission_id" uuid NOT NULL,
	"place" smallint NOT NULL,
	"note" text,
	CONSTRAINT "event_results_event_id_submission_id_pk" PRIMARY KEY("event_id","submission_id"),
	CONSTRAINT "event_results_place_check" CHECK ("event_results"."place" >= 1 and char_length("event_results"."note") <= 500)
);--> statement-breakpoint
ALTER TABLE "events" ADD CONSTRAINT "events_cover_asset_id_event_assets_id_fk" FOREIGN KEY ("cover_asset_id") REFERENCES "public"."event_assets"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "events" ADD CONSTRAINT "events_cover_square_asset_id_event_assets_id_fk" FOREIGN KEY ("cover_square_asset_id") REFERENCES "public"."event_assets"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "events" ADD CONSTRAINT "events_stage_override_id_event_stages_id_fk" FOREIGN KEY ("stage_override_id") REFERENCES "public"."event_stages"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "events" ADD CONSTRAINT "events_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_stages" ADD CONSTRAINT "event_stages_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_assets" ADD CONSTRAINT "event_assets_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_submissions" ADD CONSTRAINT "event_submissions_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_submissions" ADD CONSTRAINT "event_submissions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_submissions" ADD CONSTRAINT "event_submissions_reviewed_by_users_id_fk" FOREIGN KEY ("reviewed_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_submission_images" ADD CONSTRAINT "event_submission_images_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_submission_images" ADD CONSTRAINT "event_submission_images_uploader_id_users_id_fk" FOREIGN KEY ("uploader_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_submission_images" ADD CONSTRAINT "event_submission_images_submission_id_event_submissions_id_fk" FOREIGN KEY ("submission_id") REFERENCES "public"."event_submissions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_votes" ADD CONSTRAINT "event_votes_submission_id_event_submissions_id_fk" FOREIGN KEY ("submission_id") REFERENCES "public"."event_submissions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_votes" ADD CONSTRAINT "event_votes_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_votes" ADD CONSTRAINT "event_votes_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_results" ADD CONSTRAINT "event_results_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_results" ADD CONSTRAINT "event_results_submission_id_event_submissions_id_fk" FOREIGN KEY ("submission_id") REFERENCES "public"."event_submissions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "events_visibility_idx" ON "events" USING btree ("visibility","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "event_stages_event_idx" ON "event_stages" USING btree ("event_id","starts_at");--> statement-breakpoint
CREATE INDEX "event_assets_event_idx" ON "event_assets" USING btree ("event_id");--> statement-breakpoint
CREATE INDEX "event_submissions_queue_idx" ON "event_submissions" USING btree ("event_id","status","created_at" DESC NULLS LAST,"id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "event_submissions_user_idx" ON "event_submissions" USING btree ("event_id","user_id");--> statement-breakpoint
CREATE INDEX "event_submission_images_submission_idx" ON "event_submission_images" USING btree ("submission_id");--> statement-breakpoint
CREATE INDEX "event_submission_images_pending_idx" ON "event_submission_images" USING btree ("uploader_id","expires_at") WHERE "event_submission_images"."submission_id" IS NULL;--> statement-breakpoint
CREATE INDEX "event_votes_user_idx" ON "event_votes" USING btree ("event_id","user_id");--> statement-breakpoint
CREATE FUNCTION queue_deleted_event_image() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO media_deletions (key) VALUES (OLD.object_key)
  ON CONFLICT (key) DO UPDATE SET available_at = now();
  RETURN OLD;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER event_assets_object_cleanup AFTER DELETE ON event_assets
FOR EACH ROW EXECUTE FUNCTION queue_deleted_event_image();--> statement-breakpoint
CREATE TRIGGER event_submission_images_object_cleanup AFTER DELETE ON event_submission_images
FOR EACH ROW EXECUTE FUNCTION queue_deleted_event_image();
