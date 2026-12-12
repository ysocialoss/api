import { and, eq } from "drizzle-orm";
import { db } from "./db/index.ts";
import {
  dmMembers,
  notifications,
  pushDeliveries,
  pushSubscriptions,
  users,
} from "./db/schema.ts";
import { env } from "./config.ts";
import { blockState } from "./blocks.ts";

type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Event = Pick<
  typeof notifications.$inferInsert,
  "recipientId" | "actorId" | "kind" | "postId" | "subject" | "conversationId"
>;

// Call in the action's transaction. Failed or replayed actions never fan out.
export async function recordNotification(tx: Transaction, event: Event, { push = true } = {}) {
  if (event.recipientId === event.actorId) return;
  const state = await blockState(tx, event.recipientId, event.actorId);
  if (state.blocking || state.blockedBy) return;
  const [recipient] = await tx.select({ mutedKinds: users.mutedNotificationKinds, status: users.presenceStatus })
    .from(users).where(eq(users.id, event.recipientId));
  if (!recipient) return;
  const muted = recipient.mutedKinds.includes(event.kind);
  // Message notification rows also track unread messages inside conversations.
  if (muted && !event.conversationId) return;
  const [saved] = await tx
    .insert(notifications)
    .values(event)
    .onConflictDoNothing()
    .returning({ id: notifications.id });
  if (!saved || !push || muted || recipient.status === "dnd" || !env.PUSH) return;
  if (event.conversationId) {
    const [member] = await tx.select({ mutedAt: dmMembers.mutedAt }).from(dmMembers)
      .where(and(eq(dmMembers.conversationId, event.conversationId), eq(dmMembers.userId, event.recipientId)));
    if (member?.mutedAt) return;
  }
  const subscriptions = await tx
    .select({ id: pushSubscriptions.id })
    .from(pushSubscriptions)
    .where(eq(pushSubscriptions.userId, event.recipientId));
  if (subscriptions.length)
    await tx.insert(pushDeliveries).values(
      subscriptions.map(({ id }) => ({
        notificationId: saved.id,
        subscriptionId: id,
      })),
    );
}
