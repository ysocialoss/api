import { sql } from "drizzle-orm";
import { z } from "zod";
import type { db } from "./db/index.ts";

const change = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("conversation"), id: z.uuid(), roster: z.boolean(), message: z.uuid().optional(), read: z.literal(true).optional(), receipts: z.literal(true).optional() }),
  z.strictObject({ type: z.literal("typing"), id: z.uuid(), userId: z.uuid() }),
  z.strictObject({ type: z.literal("call"), id: z.uuid() }),
  z.strictObject({ type: z.literal("devices") }),
  z.strictObject({ type: z.literal("notifications") }),
  z.strictObject({ type: z.literal("previews"), hidden: z.boolean() }),
  z.strictObject({ type: z.literal("status"), status: z.enum(["online", "idle", "dnd", "offline"]) }),
]);
export const dmEvent = z.strictObject({ userId: z.uuid(), change });
type Change = z.infer<typeof change>;
type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

export async function publishDmChange(tx: Transaction, userId: string, change: Change) {
  await tx.execute(sql`select pg_notify('live_dm', ${JSON.stringify({ userId, change })})`);
}

export async function publishTyping(database: Pick<typeof db, "execute">, recipientId: string, conversationId: string, userId: string) {
  const payload = JSON.stringify({ userId: recipientId, change: { type: "typing", id: conversationId, userId } });
  await database.execute(sql`select pg_notify('live_dm', ${payload})`);
}

export async function publishDmDeviceChange(tx: Transaction, userId: string) {
  await publishDmChange(tx, userId, { type: "devices" });
  await tx.execute(sql`select pg_notify('live_dm', json_build_object(
    'userId', other.user_id,
    'change', json_build_object('type', 'conversation', 'id', c.id, 'roster', true)
  )::text) from dm_members mine
    join dm_conversations c on c.id = mine.conversation_id
    join dm_members other on other.conversation_id = c.id and other.user_id <> mine.user_id and other.left_at is null
    where mine.user_id = ${userId}::uuid and mine.left_at is null and (c.kind = 'group' or c.invite_status in ('pending', 'accepted'))`);
}
