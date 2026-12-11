CREATE TABLE "dm_call_participants" (
	"call_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"joined_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "dm_call_participants_call_id_user_id_pk" PRIMARY KEY("call_id","user_id")
);
--> statement-breakpoint
ALTER TABLE "dm_call_participants" ADD CONSTRAINT "dm_call_participants_call_id_dm_calls_id_fk" FOREIGN KEY ("call_id") REFERENCES "public"."dm_calls"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dm_call_participants" ADD CONSTRAINT "dm_call_participants_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "dm_messages_call_idx" ON "dm_messages" (("system" ->> 'callId')) WHERE "kind" = 'system' AND ("system" ->> 'type') = 'call';
