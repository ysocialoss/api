import { sql } from "drizzle-orm";
import type { db } from "./db/index.ts";

type Database = Pick<typeof db, "execute">;

export async function clearUnreachableUnread(database: Database, userId: string, conversationId: string) {
  const result = await database.execute(sql`
    update notifications n set read_at = now()
    from dm_members mem
    where n.recipient_id = ${userId} and n.conversation_id = ${conversationId}
      and n.kind in ('dm_message', 'dm_invite') and n.read_at is null
      and mem.conversation_id = n.conversation_id and mem.user_id = n.recipient_id
      and not exists (
        select 1 from dm_messages m
        where m.id::text = n.subject and m.conversation_id = n.conversation_id
          and m.deleted_at is null and m.sequence > mem.joined_sequence
          and (
            m.kind = 'system'
            or exists (
              select 1 from dm_devices d
              join users u on u.id = d.user_id and u.dm_generation = d.generation
              where d.user_id = n.recipient_id and d.revoked_at is null
                and (d.root or d.approved_by is not null)
                and jsonb_exists(m.envelopes, d.id::text)
            )
          )
      )
    returning n.id`);
  return result.rows.length;
}
