CREATE TABLE "app_login_codes" (
	"code_hash" text PRIMARY KEY NOT NULL,
	"session_hash" text NOT NULL,
	"encrypted_token" text NOT NULL,
	"challenge" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	CONSTRAINT "app_login_codes_session_hash_unique" UNIQUE("session_hash")
);
--> statement-breakpoint
ALTER TABLE "oauth_transactions" ADD COLUMN "app_redirect" text;--> statement-breakpoint
ALTER TABLE "oauth_transactions" ADD COLUMN "app_challenge" text;--> statement-breakpoint
ALTER TABLE "app_login_codes" ADD CONSTRAINT "app_login_codes_session_hash_auth_sessions_token_hash_fk" FOREIGN KEY ("session_hash") REFERENCES "public"."auth_sessions"("token_hash") ON DELETE cascade ON UPDATE no action;