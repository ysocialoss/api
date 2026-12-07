-- Native app login (see POST /auth/app/token): the app's redirect and PKCE challenge travel
-- with the OAuth transaction, and the finished login waits as a short-lived one-time code.
ALTER TABLE "oauth_transactions" ADD COLUMN "app_redirect" text;--> statement-breakpoint
ALTER TABLE "oauth_transactions" ADD COLUMN "app_code_challenge" text;--> statement-breakpoint
CREATE TABLE "app_login_codes" (
	"code_hash" text PRIMARY KEY NOT NULL,
	"identity_id" uuid NOT NULL,
	"session_version" integer NOT NULL,
	"encrypted_tokens" text NOT NULL,
	"refresh_after" timestamp with time zone NOT NULL,
	"code_challenge" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL
);--> statement-breakpoint
ALTER TABLE "app_login_codes" ADD CONSTRAINT "app_login_codes_identity_id_auth_identities_id_fk" FOREIGN KEY ("identity_id") REFERENCES "public"."auth_identities"("id") ON DELETE cascade ON UPDATE no action;
