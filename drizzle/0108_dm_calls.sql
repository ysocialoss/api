ALTER TYPE "public"."notification_kind" ADD VALUE 'dm_call';--> statement-breakpoint
ALTER TABLE "notifications" DROP CONSTRAINT "notifications_subject_check";--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_subject_check" CHECK (case
        when "notifications"."kind"::text in ('dm_invite', 'dm_message', 'dm_call') then "notifications"."conversation_id" is not null and "notifications"."post_id" is null
        when "notifications"."kind"::text in ('follow', 'friend') then "notifications"."conversation_id" is null and "notifications"."post_id" is null
        else "notifications"."conversation_id" is null and "notifications"."post_id" is not null
      end);--> statement-breakpoint
CREATE TABLE "dm_calls" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"conversation_id" uuid NOT NULL,
	"started_by" uuid NOT NULL,
	"participant_count" integer DEFAULT 0 NOT NULL,
	"started_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"empty_since" timestamp (3) with time zone DEFAULT now(),
	"ended_at" timestamp (3) with time zone,
	CONSTRAINT "dm_calls_count_check" CHECK ("dm_calls"."participant_count" >= 0)
);--> statement-breakpoint
CREATE TABLE "dm_call_rings" (
	"call_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"rings_until" timestamp (3) with time zone NOT NULL,
	CONSTRAINT "dm_call_rings_call_id_user_id_pk" PRIMARY KEY("call_id","user_id")
);--> statement-breakpoint
ALTER TABLE "dm_calls" ADD CONSTRAINT "dm_calls_conversation_id_dm_conversations_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."dm_conversations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dm_calls" ADD CONSTRAINT "dm_calls_started_by_users_id_fk" FOREIGN KEY ("started_by") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dm_call_rings" ADD CONSTRAINT "dm_call_rings_call_id_dm_calls_id_fk" FOREIGN KEY ("call_id") REFERENCES "public"."dm_calls"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dm_call_rings" ADD CONSTRAINT "dm_call_rings_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "dm_calls_conversation_live_idx" ON "dm_calls" USING btree ("conversation_id") WHERE "dm_calls"."ended_at" is null;--> statement-breakpoint
CREATE INDEX "dm_calls_empty_idx" ON "dm_calls" USING btree ("empty_since") WHERE "dm_calls"."ended_at" is null;--> statement-breakpoint
CREATE INDEX "dm_call_rings_user_idx" ON "dm_call_rings" USING btree ("user_id");
