-- Native app login (see POST /auth/app/token). This replaces the first app login migration (0090),
-- which may already be applied, so every step is idempotent: the old one-time code table is
-- dropped (its codes live for a minute at most) and the transaction columns are brought to the
-- current names.
DROP TABLE IF EXISTS "app_login_codes";--> statement-breakpoint
ALTER TABLE "oauth_transactions" DROP COLUMN IF EXISTS "app_challenge";--> statement-breakpoint
ALTER TABLE "oauth_transactions" ADD COLUMN IF NOT EXISTS "app_redirect" text;--> statement-breakpoint
ALTER TABLE "oauth_transactions" ADD COLUMN IF NOT EXISTS "app_code_challenge" text;--> statement-breakpoint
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
