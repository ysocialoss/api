ALTER TYPE "public"."notification_kind" ADD VALUE 'voice_chat_invite';--> statement-breakpoint
CREATE TABLE "voice_chats" (
	"post_id" uuid PRIMARY KEY NOT NULL,
	"host_id" uuid NOT NULL,
	"audience" text NOT NULL,
	"participant_count" integer DEFAULT 0 NOT NULL,
	"removed_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL,
	"started_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"empty_since" timestamp (3) with time zone DEFAULT now(),
	"ended_at" timestamp (3) with time zone,
	CONSTRAINT "voice_chats_audience_check" CHECK ("voice_chats"."audience" in ('people', 'friends', 'public')),
	CONSTRAINT "voice_chats_count_check" CHECK ("voice_chats"."participant_count" >= 0)
);--> statement-breakpoint
CREATE TABLE "voice_chat_invitees" (
	"post_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	CONSTRAINT "voice_chat_invitees_post_id_user_id_pk" PRIMARY KEY("post_id","user_id")
);--> statement-breakpoint
ALTER TABLE "voice_chats" ADD CONSTRAINT "voice_chats_post_id_posts_id_fk" FOREIGN KEY ("post_id") REFERENCES "public"."posts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "voice_chats" ADD CONSTRAINT "voice_chats_host_id_users_id_fk" FOREIGN KEY ("host_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "voice_chat_invitees" ADD CONSTRAINT "voice_chat_invitees_post_id_voice_chats_post_id_fk" FOREIGN KEY ("post_id") REFERENCES "public"."voice_chats"("post_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "voice_chat_invitees" ADD CONSTRAINT "voice_chat_invitees_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "voice_chats_host_live_idx" ON "voice_chats" USING btree ("host_id") WHERE "voice_chats"."ended_at" is null;--> statement-breakpoint
CREATE INDEX "voice_chats_empty_idx" ON "voice_chats" USING btree ("empty_since") WHERE "voice_chats"."ended_at" is null;--> statement-breakpoint
CREATE INDEX "voice_chat_invitees_user_idx" ON "voice_chat_invitees" USING btree ("user_id");
