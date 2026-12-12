import { randomUUID } from "node:crypto";
import { Router } from "express";
import { and, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "./db/index.ts";
import { dmCallParticipants, dmCallRings, dmCalls, dmConversations, dmMessages, notifications, users } from "./db/schema.ts";
import { AuthError } from "./auth/provider.ts";
import { requireApprovedUser, requireUser } from "./auth/request.ts";
import { blockState } from "./blocks.ts";
import { limitUser } from "./rate-limits.ts";
import { publishDmChange } from "./dm-events.ts";
import { insertSystemMessage } from "./dm-members.ts";
import { recordNotification } from "./notification-events.ts";
import { userSelection } from "./user-data.ts";
import {
  cachedIdentities,
  closeVoiceChatRoom,
  forgetRoomReads,
  idleSql,
  liveParticipants,
  mintRoomToken,
  rooms,
  voiceChatsEnabled,
  watchingAttribute,
  watchingSchema,
} from "./voice-chats.ts";
import { DM_CALL_SWEEP_LOCK, withSweepLock } from "./sweep-lock.ts";

const RING_MS = 30_000;
const EMPTY_GRACE_MS = 10_000;
const SWEEP_INTERVAL_MS = 5_000;
const SYNC_DELAY_MS = 500;
const LEFT_JOIN_GRACE_MS = 2_000;
const LEFT_SYNC_DELAY_MS = 150;
const ROOM_PREFIX = "dm-";

type Executor = Pick<typeof db, "select" | "insert" | "update" | "delete" | "execute">;

const roomOf = (conversationId: string) => `${ROOM_PREFIX}${conversationId}`;

export function dmCallConversation(room: string | undefined) {
  if (!room?.startsWith(ROOM_PREFIX)) return null;
  const id = room.slice(ROOM_PREFIX.length);
  return z.uuid().safeParse(id).success ? id : null;
}

type Person = { id: string; optedOut: boolean; muted: boolean; kind: "direct" | "group" };

async function acceptedPeople(database: Executor, conversationId: string): Promise<Person[]> {
  const rows = await database.execute<{ id: string; opted_out: boolean; muted: boolean; kind: "direct" | "group" }>(sql`
    select m.user_id as id, u.dm_opted_out as opted_out, (m.muted_at is not null) as muted, c.kind
    from dm_conversations c
    join dm_members m on m.conversation_id = c.id and m.left_at is null and m.status = 'accepted'
    join users u on u.id = m.user_id and u.approved_at is not null and u.banned_at is null
    where c.id = ${conversationId}::uuid and (c.kind = 'group' or c.invite_status = 'accepted')`);
  return rows.rows.map((row) => ({ id: row.id, optedOut: row.opted_out, muted: row.muted, kind: row.kind }));
}

async function publishToMembers(database: Parameters<typeof publishDmChange>[0], conversationId: string, people?: Person[]) {
  for (const { id } of people ?? await acceptedPeople(database, conversationId))
    await publishDmChange(database, id, { type: "call", id: conversationId });
}

async function publishCallMessage(database: Parameters<typeof publishDmChange>[0], conversationId: string, callId: string, people?: Person[]) {
  const [row] = await database.select({ id: dmMessages.id }).from(dmMessages).where(and(
    eq(dmMessages.conversationId, conversationId), eq(dmMessages.kind, "system"),
    sql`${dmMessages.system} ->> 'type' = 'call' and ${dmMessages.system} ->> 'callId' = ${callId}`,
  ));
  if (!row) return;
  for (const { id } of people ?? await acceptedPeople(database, conversationId))
    await publishDmChange(database, id, { type: "conversation", id: conversationId, roster: false, message: row.id });
}

async function dropCallNotifications(database: Executor, callId: string, recipientId?: string) {
  await database.delete(notifications).where(and(
    eq(notifications.kind, "dm_call"),
    eq(notifications.subject, callId),
    recipientId ? eq(notifications.recipientId, recipientId) : undefined,
  ));
}

export async function endDmCall(callId: string, conversationId: string, options: { idleFor?: number; joinGrace?: number } = {}) {
  const ended = await db.transaction(async (tx) => {
    const rows = await tx.update(dmCalls)
      .set({ endedAt: new Date(), participantCount: 0 })
      .where(and(
        eq(dmCalls.id, callId),
        sql`${dmCalls.endedAt} is null`,
        options.idleFor === undefined ? undefined : idleSql(dmCalls, options.idleFor, options.joinGrace),
      ))
      .returning({ id: dmCalls.id });
    if (!rows.length) return false;
    await tx.delete(dmCallRings).where(eq(dmCallRings.callId, callId));
    await dropCallNotifications(tx, callId);
    await publishToMembers(tx, conversationId);
    await publishCallMessage(tx, conversationId, callId);
    return true;
  });
  forgetRoomReads(roomOf(conversationId));
  await closeVoiceChatRoom(roomOf(conversationId));
  return ended;
}

async function readCalls(viewerId: string, conversationId?: string) {
  const found = await db.execute<{ id: string; conversation_id: string; started_by: string; started_at: Date }>(sql`
    select c.id, c.conversation_id, c.started_by, c.started_at
    from dm_calls c
    join dm_members m on m.conversation_id = c.conversation_id and m.user_id = ${viewerId}::uuid
      and m.left_at is null and m.status = 'accepted'
    join dm_conversations v on v.id = c.conversation_id and (v.kind = 'group' or v.invite_status = 'accepted')
    where c.ended_at is null ${conversationId ? sql`and c.conversation_id = ${conversationId}::uuid` : sql``}
    order by c.started_at desc
    limit 50`);
  if (!found.rows.length) return [];
  const callIds = found.rows.map((row) => row.id);
  const rings = await db.select().from(dmCallRings)
    .where(and(inArray(dmCallRings.callId, callIds), sql`${dmCallRings.ringsUntil} > now()`));
  const identities = await Promise.all(found.rows.map(async (row) =>
    voiceChatsEnabled() ? await cachedIdentities(roomOf(row.conversation_id)).catch(() => []) : []));
  const wanted = new Set<string>();
  for (const ring of rings) wanted.add(ring.userId);
  for (const list of identities) for (const id of list) if (z.uuid().safeParse(id).success) wanted.add(id);
  const people = wanted.size
    ? await db.select(userSelection).from(users).where(and(inArray(users.id, [...wanted]), sql`${users.bannedAt} is null`))
    : [];
  const byId = new Map(people.map((person) => [person.id, person]));
  const now = Date.now();
  return found.rows.map((row, index) => {
    const mine = rings.find((ring) => ring.callId === row.id && ring.userId === viewerId);
    return {
      id: row.id,
      conversationId: row.conversation_id,
      startedBy: row.started_by,
      startedAt: new Date(row.started_at).toISOString(),
      participants: identities[index].flatMap((id) => byId.get(id) ?? []),
      ringing: rings
        .filter((ring) => ring.callId === row.id && ring.userId !== viewerId)
        .flatMap((ring) => {
          const user = byId.get(ring.userId);
          return user ? [{ user, ringMs: Math.max(0, ring.ringsUntil.getTime() - now) }] : [];
        }),
      myRingMs: mine ? Math.max(0, mine.ringsUntil.getTime() - now) : null,
    };
  });
}

async function writeCounts(counts: Map<string, number>) {
  if (!counts.size) return;
  const rows = JSON.stringify([...counts].map(([conversationId, count]) => ({ conversation_id: conversationId, count })));
  await db.transaction(async (tx) => {
    const changed = await tx.execute<{ conversation_id: string }>(sql`
      update dm_calls d
      set participant_count = c.count,
          empty_since = case when c.count > 0 then null else coalesce(d.empty_since, now()) end
      from jsonb_to_recordset(${rows}::jsonb) as c(conversation_id uuid, count int)
      where d.conversation_id = c.conversation_id
        and d.ended_at is null
        and (d.participant_count <> c.count or (c.count = 0) = (d.empty_since is null))
      returning d.conversation_id`);
    for (const row of changed.rows) await publishToMembers(tx, row.conversation_id);
  });
}

async function syncCount(conversationId: string, closeIfEmpty: boolean) {
  const participants = await liveParticipants(roomOf(conversationId));
  forgetRoomReads(roomOf(conversationId));
  await writeCounts(new Map([[conversationId, participants.length]]));
  if (!closeIfEmpty || participants.length) return;
  const [open] = await db.select({ id: dmCalls.id }).from(dmCalls)
    .where(and(eq(dmCalls.conversationId, conversationId), sql`${dmCalls.endedAt} is null`));
  if (open) await endDmCall(open.id, conversationId, { idleFor: 0, joinGrace: LEFT_JOIN_GRACE_MS });
}

const pendingSyncs = new Map<string, boolean>();

export function scheduleDmCallSync(conversationId: string, closeIfEmpty = false) {
  const pending = pendingSyncs.get(conversationId);
  if (pending !== undefined) {
    if (closeIfEmpty && !pending) pendingSyncs.set(conversationId, true);
    return;
  }
  pendingSyncs.set(conversationId, closeIfEmpty);
  setTimeout(() => {
    const close = pendingSyncs.get(conversationId) ?? false;
    pendingSyncs.delete(conversationId);
    syncCount(conversationId, close).catch((error) => console.error("dm call count sync failed", error));
  }, SYNC_DELAY_MS).unref();
}

const router = Router();
router.use((_req, res, next) => {
  res.set("Cache-Control", "no-store");
  next();
});

const conversationId = (value: unknown) => {
  const parsed = z.uuid().safeParse(value);
  if (!parsed.success) throw new AuthError(400, "invalid_conversation_id");
  return parsed.data;
};

router.get("/calls", async (req, res) => {
  const user = await requireApprovedUser(req);
  res.json({ calls: await readCalls(user.id) });
});

router.get("/conversations/:id/call", async (req, res) => {
  const user = await requireApprovedUser(req);
  const [call] = await readCalls(user.id, conversationId(req.params.id));
  res.json({ call: call ?? null });
});

router.post("/conversations/:id/call", async (req, res) => {
  const user = await requireUser(req);
  if (!voiceChatsEnabled()) throw new AuthError(503, "voice_chats_unavailable");
  const id = conversationId(req.params.id);
  const input = z.strictObject({ start: z.boolean() }).safeParse(req.body ?? {});
  if (!input.success) throw new AuthError(400, "invalid_dm_call");
  const call = await db.transaction(async (tx) => {
    await tx.execute(sql`select 1 from dm_conversations where id = ${id}::uuid for update`);
    const people = await acceptedPeople(tx, id);
    const self = people.find((person) => person.id === user.id);
    if (!self) throw new AuthError(404, "dm_conversation_not_found");
    const others = people.filter((person) => person.id !== user.id);
    const direct = self.kind === "direct";
    if (direct && others.length !== 1) throw new AuthError(403, "dm_conversation_unavailable");
    const reachable: Person[] = [];
    for (const other of others) {
      const state = await blockState(tx, user.id, other.id);
      if (!state.blocking && !state.blockedBy) reachable.push(other);
    }
    if (direct && !reachable.length) throw new AuthError(403, "dm_blocked");
    let [live] = await tx.update(dmCalls)
      .set({ lastJoinAt: new Date() })
      .where(and(eq(dmCalls.conversationId, id), sql`${dmCalls.endedAt} is null`))
      .returning();
    if (!live) {
      if (!input.data.start) throw new AuthError(410, "dm_call_ended");
      if (self.optedOut) throw new AuthError(403, "dm_opted_out");
      const callable = reachable.filter((person) => !person.optedOut);
      if (!callable.length) throw new AuthError(direct ? 403 : 409, direct ? "dm_recipient_opted_out" : "dm_call_nobody");
      const ringable = callable.filter((person) => !person.muted);
      [live] = await tx.insert(dmCalls).values({ conversationId: id, startedBy: user.id, lastJoinAt: new Date() }).returning();
      const until = new Date(Date.now() + RING_MS);
      if (ringable.length) await tx.insert(dmCallRings).values(ringable.map((person) => ({ callId: live.id, userId: person.id, ringsUntil: until })));
      for (const person of ringable)
        await recordNotification(tx, { recipientId: person.id, actorId: user.id, kind: "dm_call", conversationId: id, subject: live.id });
      await insertSystemMessage(tx, id, randomUUID(), { type: "call", actorId: user.id, callId: live.id });
      await tx.update(dmConversations).set({ lastMessageAt: new Date() }).where(eq(dmConversations.id, id));
      for (const person of people) await publishDmChange(tx, person.id, { type: "conversation", id, roster: false });
    }
    await tx.insert(dmCallParticipants).values({ callId: live.id, userId: user.id }).onConflictDoNothing();
    await tx.delete(dmCallRings).where(and(eq(dmCallRings.callId, live.id), eq(dmCallRings.userId, user.id)));
    await dropCallNotifications(tx, live.id, user.id);
    await publishToMembers(tx, id, people);
    return live;
  });
  res.json({ ...(await mintRoomToken(roomOf(id), user.id, true)), callId: call.id });
});

router.post("/conversations/:id/call/decline", async (req, res) => {
  const user = await requireUser(req);
  const id = conversationId(req.params.id);
  await db.transaction(async (tx) => {
    const people = await acceptedPeople(tx, id);
    if (!people.some((person) => person.id === user.id)) throw new AuthError(404, "dm_conversation_not_found");
    const [live] = await tx.select({ id: dmCalls.id }).from(dmCalls)
      .where(and(eq(dmCalls.conversationId, id), sql`${dmCalls.endedAt} is null`));
    if (!live) return;
    await tx.delete(dmCallRings).where(and(eq(dmCallRings.callId, live.id), eq(dmCallRings.userId, user.id)));
    await dropCallNotifications(tx, live.id, user.id);
    await publishToMembers(tx, id, people);
  });
  res.sendStatus(204);
});

router.post("/conversations/:id/call/left", async (req, res) => {
  const user = await requireUser(req);
  await limitUser("voice_state", user.id);
  const id = conversationId(req.params.id);
  const people = await acceptedPeople(db, id);
  if (!people.some((person) => person.id === user.id)) throw new AuthError(404, "dm_conversation_not_found");
  res.sendStatus(204);
  await new Promise((resolve) => setTimeout(resolve, LEFT_SYNC_DELAY_MS));
  await syncCount(id, true).catch((error) => console.error("dm call leave sync failed", error));
});

router.post("/conversations/:id/call/deafen", async (req, res) => {
  const user = await requireUser(req);
  await limitUser("voice_state", user.id);
  const id = conversationId(req.params.id);
  const input = z.strictObject({ deafened: z.boolean() }).safeParse(req.body);
  if (!input.success) throw new AuthError(400, "invalid_voice_chat_state");
  const people = await acceptedPeople(db, id);
  if (!people.some((person) => person.id === user.id)) throw new AuthError(404, "dm_conversation_not_found");
  const inside = (await liveParticipants(roomOf(id))).some((participant) => participant.identity === user.id);
  if (!inside) throw new AuthError(409, "not_in_voice_chat");
  await rooms().updateParticipant(roomOf(id), user.id, { attributes: { deafened: input.data.deafened ? "1" : "" } });
  res.sendStatus(204);
});

router.post("/conversations/:id/call/watching", async (req, res) => {
  const user = await requireUser(req);
  await limitUser("voice_state", user.id);
  const id = conversationId(req.params.id);
  const input = watchingSchema.safeParse(req.body);
  if (!input.success) throw new AuthError(400, "invalid_voice_chat_state");
  const people = await acceptedPeople(db, id);
  if (!people.some((person) => person.id === user.id)) throw new AuthError(404, "dm_conversation_not_found");
  const participants = await liveParticipants(roomOf(id));
  if (!participants.some((participant) => participant.identity === user.id)) throw new AuthError(409, "not_in_voice_chat");
  await rooms().updateParticipant(roomOf(id), user.id, {
    attributes: { watching: watchingAttribute(input.data.watching, participants, user.id) },
  });
  res.sendStatus(204);
});

export default router;

export function startDmCallSweeper() {
  if (!voiceChatsEnabled()) return () => {};
  let running = false;
  const sweep = async () => {
    if (running) return;
    running = true;
    try {
      await withSweepLock(DM_CALL_SWEEP_LOCK, sweepDmCalls);
    } catch (error) {
      console.error("dm call sweep failed", error);
    } finally {
      running = false;
    }
  };
  const timer = setInterval(() => void sweep(), SWEEP_INTERVAL_MS);
  timer.unref();
  return () => clearInterval(timer);
}

async function sweepDmCalls() {
  await db.execute(sql`delete from dm_call_rings where rings_until < now() - interval '1 minute'`);
  const open = await db.select({ id: dmCalls.id, conversationId: dmCalls.conversationId }).from(dmCalls)
    .where(sql`${dmCalls.endedAt} is null`)
    .limit(500);
  if (!open.length) return;
  const live = new Map((await rooms().listRooms(open.map((call) => roomOf(call.conversationId))))
    .map((room) => [room.name, room.numParticipants]));
  await writeCounts(new Map(open.map((call) => [call.conversationId, live.get(roomOf(call.conversationId)) ?? 0])));
  const expired = await db.select({ id: dmCalls.id, conversationId: dmCalls.conversationId }).from(dmCalls)
    .where(and(
      sql`${dmCalls.endedAt} is null`,
      eq(dmCalls.participantCount, 0),
      sql`${dmCalls.emptySince} < ${new Date(Date.now() - EMPTY_GRACE_MS)}`,
    ))
    .limit(100);
  for (const call of expired) {
    const participants = await liveParticipants(roomOf(call.conversationId)).catch(() => null);
    if (participants === null) continue;
    if (participants.length) await writeCounts(new Map([[call.conversationId, participants.length]]));
    else await endDmCall(call.id, call.conversationId, { idleFor: EMPTY_GRACE_MS });
  }
}
