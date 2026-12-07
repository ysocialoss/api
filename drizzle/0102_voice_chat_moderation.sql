ALTER TABLE "voice_chats" ADD COLUMN "muted_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL;--> statement-breakpoint
CREATE TABLE "voice_chat_kick_votes" (
	"post_id" uuid NOT NULL,
	"target_id" uuid NOT NULL,
	"voter_id" uuid NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "voice_chat_kick_votes_post_id_target_id_voter_id_pk" PRIMARY KEY("post_id","target_id","voter_id"),
	CONSTRAINT "voice_chat_kick_votes_not_self" CHECK ("voice_chat_kick_votes"."target_id" <> "voice_chat_kick_votes"."voter_id")
);--> statement-breakpoint
ALTER TABLE "voice_chat_kick_votes" ADD CONSTRAINT "voice_chat_kick_votes_post_id_voice_chats_post_id_fk" FOREIGN KEY ("post_id") REFERENCES "public"."voice_chats"("post_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "voice_chat_kick_votes" ADD CONSTRAINT "voice_chat_kick_votes_target_id_users_id_fk" FOREIGN KEY ("target_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "voice_chat_kick_votes" ADD CONSTRAINT "voice_chat_kick_votes_voter_id_users_id_fk" FOREIGN KEY ("voter_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
