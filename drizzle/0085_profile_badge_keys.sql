UPDATE "users" SET "badges" = (
	SELECT COALESCE(jsonb_agg(
		CASE
			WHEN b->>'icon' = 'terminal' AND b->>'tooltip' = 'Developed this' THEN jsonb_build_object('id', b->>'id', 'key', 'developer')
			WHEN b->>'icon' = 'bug' AND b->>'tooltip' = 'Helped find and report bugs' THEN jsonb_build_object('id', b->>'id', 'key', 'bug-hunter')
			WHEN b->>'icon' = 'heart-handshake' AND b->>'tooltip' = 'Contributed to the community' THEN jsonb_build_object('id', b->>'id', 'key', 'community-contributor')
			WHEN b->>'icon' = 'trophy' AND b->>'tooltip' = 'Won a community event' THEN jsonb_build_object('id', b->>'id', 'key', 'event-winner')
			ELSE b
		END
		ORDER BY ord
	), '[]'::jsonb)
	FROM jsonb_array_elements("users"."badges") WITH ORDINALITY AS t(b, ord)
) WHERE jsonb_array_length("users"."badges") > 0;--> statement-breakpoint
UPDATE "users" SET "badges" = "badges" || jsonb_build_array(jsonb_build_object('id', gen_random_uuid()::text, 'key', 'og'))
WHERE "role" = 'og' AND NOT "badges" @> '[{"key": "og"}]'::jsonb;--> statement-breakpoint
UPDATE "users" SET "badges" = "badges" || jsonb_build_array(jsonb_build_object('id', gen_random_uuid()::text, 'key', 'moderator'))
WHERE "role" = 'moderator' AND NOT "badges" @> '[{"key": "moderator"}]'::jsonb;--> statement-breakpoint
UPDATE "users" SET "role" = 'user' WHERE "role" = 'og';--> statement-breakpoint
ALTER TABLE "users" ALTER COLUMN "role" DROP DEFAULT;--> statement-breakpoint
ALTER TYPE "public"."user_role" RENAME TO "user_role_old";--> statement-breakpoint
CREATE TYPE "public"."user_role" AS ENUM('admin', 'moderator', 'user');--> statement-breakpoint
ALTER TABLE "users" ALTER COLUMN "role" TYPE "public"."user_role" USING "role"::text::"public"."user_role";--> statement-breakpoint
ALTER TABLE "users" ALTER COLUMN "role" SET DEFAULT 'user';--> statement-breakpoint
DROP TYPE "public"."user_role_old";
