CREATE TABLE "invites" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code" text NOT NULL,
	"inviter_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"redeemed_by" uuid,
	"redeemed_at" timestamp with time zone,
	CONSTRAINT "invites_code_unique" UNIQUE("code"),
	CONSTRAINT "invites_redeemed_by_unique" UNIQUE("redeemed_by")
);--> statement-breakpoint
ALTER TABLE "invites" ADD CONSTRAINT "invites_inviter_id_users_id_fk" FOREIGN KEY ("inviter_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invites" ADD CONSTRAINT "invites_redeemed_by_users_id_fk" FOREIGN KEY ("redeemed_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "invites_inviter_idx" ON "invites" USING btree ("inviter_id");--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "invite_allowance" integer;--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_invite_allowance_check" CHECK ("users"."invite_allowance" IS NULL OR "users"."invite_allowance" >= 0);--> statement-breakpoint
ALTER TABLE "oauth_transactions" ADD COLUMN "invite_code" text;--> statement-breakpoint
ALTER TABLE "auth_identities" ADD COLUMN "pending_invite_code" text;
