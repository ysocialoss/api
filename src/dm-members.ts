import { and, eq, isNull, sql } from "drizzle-orm";
import type { db } from "./db/index.ts";
import { dmMembers, type DmSystemEvent, dmMessages } from "./db/schema.ts";

type Database = Pick<typeof db, "select" | "insert" | "execute">;
export type Member = typeof dmMembers.$inferSelect;

/** Members who have not left, oldest first. */
export function activeMembers(database: Database, conversationId: string) {
  return database.select().from(dmMembers)
    .where(and(eq(dmMembers.conversationId, conversationId), isNull(dmMembers.leftAt)))
    .orderBy(dmMembers.joinedAt, dmMembers.userId);
}

export async function activeMemberIds(database: Database, conversationId: string) {
  return (await activeMembers(database, conversationId)).map(({ userId }) => userId);
}

/** SQL condition: the conversation column belongs to a conversation the user is an active member of. */
export function memberOf(userId: string, conversationId: unknown) {
  return sql`exists (select 1 from dm_members where dm_members.conversation_id = ${conversationId}
    and dm_members.user_id = ${userId} and dm_members.left_at is null)`;
}

export async function latestSequence(database: Database, conversationId: string) {
  const [row] = await database.select({ value: sql<string>`coalesce(max(${dmMessages.sequence}), 0)::text` })
    .from(dmMessages).where(eq(dmMessages.conversationId, conversationId));
  return BigInt(row?.value ?? "0");
}

/** System events are plaintext rows in the message sequence; the server writes them. */
export async function insertSystemMessage(database: Database, conversationId: string, senderDeviceId: string, event: DmSystemEvent) {
  const id = crypto.randomUUID();
  await database.insert(dmMessages).values({
    id, conversationId, senderId: event.actorId, senderDeviceId, version: 0, iv: "", ciphertext: "", signature: "",
    envelopes: {}, kind: "system", system: event,
  });
  return id;
}
