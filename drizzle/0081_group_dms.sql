-- Group DMs: membership moves to dm_members for every conversation, groups get a name and roles,
-- system events share the message sequence, and read receipts get their own table.
CREATE TYPE "public"."dm_conversation_kind" AS ENUM('direct', 'group');--> statement-breakpoint
CREATE TYPE "public"."dm_member_role" AS ENUM('owner', 'admin', 'member');--> statement-breakpoint
CREATE TYPE "public"."dm_member_status" AS ENUM('pending', 'accepted');--> statement-breakpoint
CREATE TYPE "public"."dm_message_kind" AS ENUM('user', 'system');--> statement-breakpoint
ALTER TABLE "dm_conversations" ADD COLUMN "kind" "dm_conversation_kind" DEFAULT 'direct' NOT NULL;--> statement-breakpoint
ALTER TABLE "dm_conversations" ADD COLUMN "name" text;--> statement-breakpoint
ALTER TABLE "dm_conversations" ADD COLUMN "created_by" uuid;--> statement-breakpoint
ALTER TABLE "dm_conversations" ADD COLUMN "created_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "dm_conversations" ALTER COLUMN "first_user_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "dm_conversations" ALTER COLUMN "second_user_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "dm_conversations" ADD CONSTRAINT "dm_conversations_created_by_users_id_fk"
  FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dm_conversations" ADD CONSTRAINT "dm_conversations_kind_check" CHECK (
  ("kind" = 'direct' and "first_user_id" is not null and "second_user_id" is not null and "name" is null) or
  ("kind" = 'group' and "first_user_id" is null and "second_user_id" is null and "invited_by" is null and "invite_status" = 'accepted')
);--> statement-breakpoint
ALTER TABLE "dm_conversations" ADD CONSTRAINT "dm_conversations_name_check" CHECK ("name" is null or char_length("name") between 1 and 64);--> statement-breakpoint
CREATE TABLE "dm_members" (
  "conversation_id" uuid NOT NULL REFERENCES "public"."dm_conversations"("id") ON DELETE cascade,
  "user_id" uuid NOT NULL REFERENCES "public"."users"("id") ON DELETE cascade,
  "role" "dm_member_role" DEFAULT 'member' NOT NULL,
  "status" "dm_member_status" DEFAULT 'accepted' NOT NULL,
  "invited_by" uuid,
  "joined_at" timestamp with time zone DEFAULT now() NOT NULL,
  "joined_sequence" bigint DEFAULT 0 NOT NULL,
  "hidden_at" timestamp with time zone,
  "left_at" timestamp with time zone,
  CONSTRAINT "dm_members_pk" PRIMARY KEY ("conversation_id", "user_id")
);--> statement-breakpoint
CREATE INDEX "dm_members_user_idx" ON "dm_members" ("user_id") WHERE "left_at" is null;--> statement-breakpoint
INSERT INTO "dm_members" ("conversation_id", "user_id", "role", "status", "invited_by", "hidden_at")
  SELECT c.id, c.first_user_id, 'member'::dm_member_role, 'accepted'::dm_member_status, c.invited_by, c.first_hidden_at FROM dm_conversations c
  UNION ALL
  SELECT c.id, c.second_user_id, 'member'::dm_member_role, 'accepted'::dm_member_status, c.invited_by, c.second_hidden_at FROM dm_conversations c;--> statement-breakpoint
CREATE TABLE "dm_receipts" (
  "message_id" uuid NOT NULL REFERENCES "public"."dm_messages"("id") ON DELETE cascade,
  "user_id" uuid NOT NULL REFERENCES "public"."users"("id") ON DELETE cascade,
  "read_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "dm_receipts_pk" PRIMARY KEY ("message_id", "user_id")
);--> statement-breakpoint
INSERT INTO "dm_receipts" ("message_id", "user_id", "read_at")
  SELECT m.id, n.recipient_id, n.read_at FROM notifications n
  JOIN dm_messages m ON m.conversation_id = n.conversation_id AND m.id::text = n.subject
  WHERE n.kind IN ('dm_message', 'dm_invite') AND n.read_at IS NOT NULL
  ON CONFLICT DO NOTHING;--> statement-breakpoint
ALTER TABLE "dm_messages" ADD COLUMN "kind" "dm_message_kind" DEFAULT 'user' NOT NULL;--> statement-breakpoint
ALTER TABLE "dm_messages" ADD COLUMN "system" jsonb;--> statement-breakpoint
ALTER TABLE "dm_messages" ADD CONSTRAINT "dm_messages_system_check" CHECK (("kind" = 'system') = ("system" is not null));--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "dm_read_receipts" boolean DEFAULT true NOT NULL;
