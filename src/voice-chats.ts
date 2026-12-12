import express, { Router } from "express";
import { type AnyColumn, and, eq, inArray, isNotNull, isNull, lt, notInArray, or, sql } from "drizzle-orm";
import { z } from "zod";
import {
  AccessToken,
  RoomServiceClient,
  TrackSource,
  WebhookReceiver,
} from "livekit-server-sdk";
import { db } from "./db/index.ts";
import { posts, users, voiceChatKickVotes, voiceChats } from "./db/schema.ts";
import { env } from "./config.ts";
import { AuthError } from "./auth/provider.ts";
import { requireUser, readViewerId } from "./auth/request.ts";
import { blockState } from "./blocks.ts";
import { limitUser } from "./rate-limits.ts";
import { voiceChatAllowedSql } from "./post-data.ts";
import { publishLiveChange } from "./live-events.ts";
import { userSelection } from "./user-data.ts";
import { dmCallConversation, scheduleDmCallSync } from "./dm-calls.ts";
import { VOICE_CHAT_SWEEP_LOCK, withSweepLock } from "./sweep-lock.ts";

const TOKEN_TTL_SECONDS = 10 * 60;
export const JOIN_GRACE_MS = 20_000;
// A chat nobody has been in for this long is over.
const EMPTY_GRACE_MS = 30_000;
const SWEEP_INTERVAL_MS = 10_000;
const SYNC_DELAY_MS = 500;
const PARTICIPANTS_CACHE_MS = 2000;
const LIVEKIT_TIMEOUT_SECONDS = 5;

export const voiceChatsEnabled = () => Boolean(env.LIVEKIT_URL && env.LIVEKIT_API_KEY && env.LIVEKIT_API_SECRET);

// The REST API lives on the same host as the signalling socket unless LIVEKIT_API_URL says otherwise.
function apiUrl() {
  if (env.LIVEKIT_API_URL) return env.LIVEKIT_API_URL;
  const url = new URL(env.LIVEKIT_URL!);
  url.protocol = url.protocol === "wss:" ? "https:" : "http:";
  return url.origin;
}

let roomService: RoomServiceClient | undefined;
export function rooms() {
  if (!voiceChatsEnabled()) throw new AuthError(503, "voice_chats_unavailable");
  roomService ??= new RoomServiceClient(apiUrl(), env.LIVEKIT_API_KEY, env.LIVEKIT_API_SECRET, {
    requestTimeout: LIVEKIT_TIMEOUT_SECONDS,
  });
  return roomService;
}

/** Closes the LiveKit room of a voice chat. Best effort: the room also closes itself once empty. */
export async function closeVoiceChatRoom(postId: string) {
  if (!voiceChatsEnabled()) return;
  try {
    await rooms().deleteRoom(postId);
  } catch (error) {
    // 404: the room was never opened or already closed.
    if ((error as { status?: number }).status !== 404) console.error("voice chat: failed to close room", postId, error);
  }
}

// Voice and screen sharing: no camera or data messages. Host-muted people can only listen.
function grants(canSpeak: boolean) {
  return {
    canSubscribe: true,
    canPublish: canSpeak,
    canPublishSources: canSpeak ? [TrackSource.MICROPHONE, TrackSource.SCREEN_SHARE, TrackSource.SCREEN_SHARE_AUDIO] : [],
    canPublishData: false,
  };
}

export const MAX_WATCHED_STREAMS = 25;
export const watchingSchema = z.strictObject({ watching: z.array(z.uuid()).max(MAX_WATCHED_STREAMS) });

export function watchingAttribute(ids: string[], participants: { identity: string }[], self: string) {
  const present = new Set(participants.map((participant) => participant.identity));
  return [...new Set(ids)].filter((id) => id !== self && present.has(id)).join(",");
}

export async function mintRoomToken(room: string, userId: string, canSpeak: boolean) {
  const [profile] = await db.select(userSelection).from(users).where(eq(users.id, userId));
  const token = new AccessToken(env.LIVEKIT_API_KEY, env.LIVEKIT_API_SECRET, {
    identity: userId,
    name: profile?.displayName || profile?.handle || "",
    metadata: JSON.stringify({ handle: profile?.handle ?? "", avatarUrl: profile?.avatarUrl ?? null }),
    attributes: canSpeak ? {} : { hostMuted: "1" },
    ttl: TOKEN_TTL_SECONDS,
  });
  token.addGrant({
    room,
    roomJoin: true,
    ...grants(canSpeak),
    canUpdateOwnMetadata: false,
  });
  return {
    url: env.LIVEKIT_URL,
    token: await token.toJwt(),
    expiresAt: new Date(Date.now() + TOKEN_TTL_SECONDS * 1000).toISOString(),
  };
}

export async function othersInRoom(postId: string, hostId: string) {
  try {
    return (await liveParticipants(postId)).filter((participant) => participant.identity !== hostId).length;
  } catch {
    return null;
  }
}

export async function liveParticipants(postId: string) {
  try {
    return await rooms().listParticipants(postId);
  } catch (error) {
    if ((error as { status?: number }).status === 404) return [];
    throw error;
  }
}

type IdleColumns = { participantCount: AnyColumn; emptySince: AnyColumn; lastJoinAt: AnyColumn };
export function idleSql(table: IdleColumns, idleFor: number, joinGrace = JOIN_GRACE_MS) {
  const emptyBefore = new Date(Date.now() - idleFor);
  const joinedBefore = new Date(Date.now() - joinGrace);
  return and(
    eq(table.participantCount, 0),
    idleFor > 0 ? lt(table.emptySince, emptyBefore) : undefined,
    or(isNull(table.lastJoinAt), lt(table.lastJoinAt, joinedBefore)),
  );
}

type Chat = typeof voiceChats.$inferSelect;
/** The voice chat on a post the viewer may see, or a 404. */
async function readChat(postId: string, viewerId: string | null): Promise<Chat> {
  const [chat] = await db
    .select({ chat: voiceChats })
    .from(voiceChats)
    .innerJoin(posts, eq(posts.id, voiceChats.postId))
    .innerJoin(users, eq(users.id, posts.authorId))
    .where(and(
      eq(voiceChats.postId, postId),
      isNull(posts.hiddenAt),
      isNull(users.bannedAt),
      voiceChatAllowedSql(viewerId, sql`${voiceChats.postId}`),
    ));
  if (!chat) throw new AuthError(404, "voice_chat_not_found");
  return chat.chat;
}

const participantReads = new Map<string, { at: number; identities: Promise<string[]> }>();

type Probe = { status: "ok" | "unavailable" | "off"; checkedAt: string; latencyMs: number; rooms: number | null };
let probeCache: { probe: Probe; expires: number } | undefined;

export async function probeVoiceServer(): Promise<Probe> {
  if (probeCache && probeCache.expires > Date.now()) return probeCache.probe;
  const started = performance.now();
  let status: Probe["status"] = "off";
  let count: number | null = null;
  if (voiceChatsEnabled()) {
    try {
      count = (await rooms().listRooms()).length;
      status = "ok";
    } catch {
      status = "unavailable";
    }
  }
  const probe = { status, checkedAt: new Date().toISOString(), latencyMs: Math.round(performance.now() - started), rooms: count };
  probeCache = { probe, expires: Date.now() + 30_000 };
  return probe;
}

export async function endChat(postId: string, options: { idleFor?: number } = {}) {
  const ended = await db.transaction(async (tx) => {
    const rows = await tx.update(voiceChats)
      .set({ endedAt: new Date(), participantCount: 0 })
      .where(and(
        eq(voiceChats.postId, postId),
        isNull(voiceChats.endedAt),
        options.idleFor === undefined ? undefined : idleSql(voiceChats, options.idleFor),
      ))
      .returning({ postId: voiceChats.postId });
    await tx.delete(voiceChatKickVotes).where(eq(voiceChatKickVotes.postId, postId));
    if (rows.length) await publishLiveChange(tx, [postId]);
    return rows.length > 0;
  });
  participantReads.delete(postId);
  await closeVoiceChatRoom(postId);
  return ended;
}

export function forgetRoomReads(room: string) {
  participantReads.delete(room);
}

export function cachedIdentities(postId: string) {
  const now = Date.now();
  const hit = participantReads.get(postId);
  if (hit && now - hit.at < PARTICIPANTS_CACHE_MS) return hit.identities;
  if (participantReads.size > 500)
    for (const [id, entry] of participantReads) if (now - entry.at >= PARTICIPANTS_CACHE_MS) participantReads.delete(id);
  const identities = liveParticipants(postId).then((participants) => participants.map((participant) => participant.identity));
  const entry = { at: now, identities };
  participantReads.set(postId, entry);
  identities.catch(() => {
    if (participantReads.get(postId) === entry) participantReads.delete(postId);
  });
  return identities;
}

async function writeCounts(counts: Map<string, number>) {
  if (!counts.size) return;
  const rows = JSON.stringify([...counts].map(([postId, count]) => ({ post_id: postId, count })));
  await db.transaction(async (tx) => {
    const changed = await tx.execute<{ post_id: string }>(sql`
      update voice_chats v
      set participant_count = c.count,
          empty_since = case when c.count > 0 then null else coalesce(v.empty_since, now()) end
      from jsonb_to_recordset(${rows}::jsonb) as c(post_id uuid, count int)
      where v.post_id = c.post_id
        and v.ended_at is null
        and (v.participant_count <> c.count or (c.count = 0) = (v.empty_since is null))
      returning v.post_id
    `);
    await publishLiveChange(tx, changed.rows.map((row) => row.post_id));
  });
}

async function syncCount(postId: string, left: ReadonlySet<string> = new Set()) {
  const participants = await liveParticipants(postId);
  participantReads.delete(postId);
  await writeCounts(new Map([[postId, participants.filter((participant) => !left.has(participant.sid)).length]]));
}

const pendingSyncs = new Map<string, Set<string>>();

function scheduleSync(postId: string, leftSid?: string) {
  const pending = pendingSyncs.get(postId);
  if (pending) {
    if (leftSid) pending.add(leftSid);
    return;
  }
  pendingSyncs.set(postId, new Set(leftSid ? [leftSid] : []));
  setTimeout(() => {
    const left = pendingSyncs.get(postId) ?? new Set<string>();
    pendingSyncs.delete(postId);
    syncCount(postId, left).catch((error) => console.error("voice chat count sync failed", error));
  }, SYNC_DELAY_MS).unref();
}

const router = Router();
router.use((_req, res, next) => {
  res.set("Cache-Control", "no-store");
  next();
});
router.get("/", (_req, res) => {
  res.json({ available: voiceChatsEnabled() });
});
router.use("/:postId", (req, _res, next) => {
  if (!z.uuid().safeParse(req.params.postId).success) throw new AuthError(400, "invalid_post_id");
  next();
});

router.get("/:postId", async (req, res) => {
  const viewerId = await readViewerId(req);
  const chat = await readChat(req.params.postId, viewerId);
  const identities = chat.endedAt || !voiceChatsEnabled() ? [] : await cachedIdentities(chat.postId);
  const ids = identities.filter((id) => z.uuid().safeParse(id).success);
  const people = ids.length
    ? await db.select(userSelection).from(users).where(and(inArray(users.id, ids), isNull(users.bannedAt)))
    : [];
  res.json({
    postId: chat.postId,
    hostId: chat.hostId,
    audience: chat.audience,
    startedAt: chat.startedAt.toISOString(),
    endedAt: chat.endedAt?.toISOString() ?? null,
    participantCount: chat.participantCount,
    participants: people,
  });
});

router.post("/:postId/token", async (req, res) => {
  const user = await requireUser(req);
  if (!voiceChatsEnabled()) throw new AuthError(503, "voice_chats_unavailable");
  const chat = await readChat(req.params.postId, user.id);
  if (chat.endedAt) throw new AuthError(410, "voice_chat_ended");
  if (chat.removedIds.includes(user.id)) throw new AuthError(403, "voice_chat_removed");
  if (chat.hostId !== user.id) {
    const state = await blockState(db, user.id, chat.hostId);
    if (state.blocking || state.blockedBy) throw new AuthError(404, "voice_chat_not_found");
  }
  const participants = await liveParticipants(chat.postId);
  const inside = participants.some((participant) => participant.identity === user.id);
  if (!inside && participants.length >= env.VOICE_CHAT_MAX_PARTICIPANTS)
    throw new AuthError(409, "voice_chat_full");
  const joining = await db.update(voiceChats)
    .set({ lastJoinAt: new Date() })
    .where(and(eq(voiceChats.postId, chat.postId), isNull(voiceChats.endedAt)))
    .returning({ postId: voiceChats.postId });
  if (!joining.length) throw new AuthError(410, "voice_chat_ended");
  res.json(await mintRoomToken(chat.postId, user.id, !chat.mutedIds.includes(user.id)));
});

router.post("/:postId/end", async (req, res) => {
  const user = await requireUser(req);
  const chat = await readChat(req.params.postId, user.id);
  if (chat.hostId !== user.id) throw new AuthError(403, "not_voice_chat_host");
  await endChat(chat.postId);
  res.sendStatus(204);
});

router.post("/:postId/remove/:userId", async (req, res) => {
  const user = await requireUser(req);
  const target = z.uuid().safeParse(req.params.userId);
  if (!target.success) throw new AuthError(400, "invalid_user_id");
  const chat = await readChat(req.params.postId, user.id);
  if (chat.hostId !== user.id) throw new AuthError(403, "not_voice_chat_host");
  if (target.data === user.id) throw new AuthError(400, "invalid_user_id");
  await db.update(voiceChats)
    .set({ removedIds: sql`array_append(array_remove(${voiceChats.removedIds}, ${target.data}::uuid), ${target.data}::uuid)` })
    .where(eq(voiceChats.postId, chat.postId));
  try {
    await rooms().removeParticipant(chat.postId, target.data);
  } catch (error) {
    if ((error as { status?: number }).status !== 404) throw error;
  }
  res.sendStatus(204);
});

const inRoom = (participants: { identity: string }[], id: string) =>
  participants.some((participant) => participant.identity === id);
const toggleSchema = (key: string) => z.strictObject({ [key]: z.boolean() });

/** Others see a deafened person with a crossed-out headphone. */
router.post("/:postId/deafen", async (req, res) => {
  const user = await requireUser(req);
  await limitUser("voice_state", user.id);
  const input = toggleSchema("deafened").safeParse(req.body);
  if (!input.success) throw new AuthError(400, "invalid_voice_chat_state");
  const chat = await readChat(req.params.postId, user.id);
  if (chat.endedAt) throw new AuthError(410, "voice_chat_ended");
  if (!inRoom(await liveParticipants(chat.postId), user.id)) throw new AuthError(409, "not_in_voice_chat");
  await rooms().updateParticipant(chat.postId, user.id, {
    attributes: { deafened: input.data.deafened ? "1" : "" },
  });
  res.sendStatus(204);
});

router.post("/:postId/watching", async (req, res) => {
  const user = await requireUser(req);
  await limitUser("voice_state", user.id);
  const input = watchingSchema.safeParse(req.body);
  if (!input.success) throw new AuthError(400, "invalid_voice_chat_state");
  const chat = await readChat(req.params.postId, user.id);
  if (chat.endedAt) throw new AuthError(410, "voice_chat_ended");
  const participants = await liveParticipants(chat.postId);
  if (!inRoom(participants, user.id)) throw new AuthError(409, "not_in_voice_chat");
  await rooms().updateParticipant(chat.postId, user.id, {
    attributes: { watching: watchingAttribute(input.data.watching, participants, user.id) },
  });
  res.sendStatus(204);
});

/** The host mutes someone for everyone. They stay muted when they rejoin. */
router.post("/:postId/mute/:userId", async (req, res) => {
  const user = await requireUser(req);
  await limitUser("voice_state", user.id);
  const target = z.uuid().safeParse(req.params.userId);
  const input = toggleSchema("muted").safeParse(req.body);
  if (!target.success || !input.success) throw new AuthError(400, "invalid_voice_chat_state");
  const chat = await readChat(req.params.postId, user.id);
  if (chat.hostId !== user.id) throw new AuthError(403, "not_voice_chat_host");
  if (target.data === user.id) throw new AuthError(400, "invalid_user_id");
  const muted = input.data.muted;
  await db.update(voiceChats)
    .set({
      mutedIds: muted
        ? sql`array_append(array_remove(${voiceChats.mutedIds}, ${target.data}::uuid), ${target.data}::uuid)`
        : sql`array_remove(${voiceChats.mutedIds}, ${target.data}::uuid)`,
    })
    .where(eq(voiceChats.postId, chat.postId));
  if (inRoom(await liveParticipants(chat.postId), target.data)) {
    await rooms().updateParticipant(chat.postId, target.data, {
      attributes: { hostMuted: muted ? "1" : "" },
      permission: { ...grants(!muted), canUpdateMetadata: false, hidden: false },
    });
  }
  res.sendStatus(204);
});

/**
 * Anyone in the chat can vote to remove someone other than the host. Three quarters of the
 * other people in the room must agree, and at least two of them. Votes are shown on the
 * target as an attribute, so everyone sees the tally.
 */
router.post("/:postId/kick-vote/:userId", async (req, res) => {
  const user = await requireUser(req);
  await limitUser("voice_state", user.id);
  const target = z.uuid().safeParse(req.params.userId);
  const input = toggleSchema("vote").safeParse(req.body);
  if (!target.success || !input.success) throw new AuthError(400, "invalid_voice_chat_state");
  const chat = await readChat(req.params.postId, user.id);
  if (chat.endedAt) throw new AuthError(410, "voice_chat_ended");
  if (target.data === user.id || target.data === chat.hostId) throw new AuthError(400, "invalid_user_id");
  const participants = await liveParticipants(chat.postId);
  if (!inRoom(participants, user.id)) throw new AuthError(409, "not_in_voice_chat");
  if (!inRoom(participants, target.data)) throw new AuthError(404, "voice_chat_participant_not_found");
  const present = participants.map((participant) => participant.identity).filter((id) => id !== target.data);
  const needed = Math.max(2, Math.ceil(present.length * 0.75));
  if (present.length < needed) throw new AuthError(409, "vote_kick_unavailable");

  const voters = await db.transaction(async (tx) => {
    await tx.execute(sql`select 1 from voice_chats where post_id = ${chat.postId}::uuid for update`);
    const key = and(eq(voiceChatKickVotes.postId, chat.postId), eq(voiceChatKickVotes.targetId, target.data));
    if (input.data.vote)
      await tx.insert(voiceChatKickVotes)
        .values({ postId: chat.postId, targetId: target.data, voterId: user.id })
        .onConflictDoNothing();
    else await tx.delete(voiceChatKickVotes).where(and(key, eq(voiceChatKickVotes.voterId, user.id)));
    // People who left take their votes with them.
    await tx.delete(voiceChatKickVotes).where(and(key, notInArray(voiceChatKickVotes.voterId, present)));
    const rows = await tx.select({ voterId: voiceChatKickVotes.voterId }).from(voiceChatKickVotes).where(key);
    return rows.map(({ voterId }) => voterId);
  });

  const kicked = voters.length >= needed;
  if (kicked) {
    await db.transaction(async (tx) => {
      await tx.update(voiceChats)
        .set({ removedIds: sql`array_append(array_remove(${voiceChats.removedIds}, ${target.data}::uuid), ${target.data}::uuid)` })
        .where(eq(voiceChats.postId, chat.postId));
      await tx.delete(voiceChatKickVotes)
        .where(and(eq(voiceChatKickVotes.postId, chat.postId), eq(voiceChatKickVotes.targetId, target.data)));
    });
    try {
      await rooms().removeParticipant(chat.postId, target.data);
    } catch (error) {
      if ((error as { status?: number }).status !== 404) throw error;
    }
  } else {
    await rooms().updateParticipant(chat.postId, target.data, {
      attributes: { kickVotes: voters.length ? JSON.stringify(voters) : "" },
    });
  }
  res.json({ votes: voters.length, needed, kicked });
});

export default router;

// LiveKit signs webhooks with the API key/secret pair in the Authorization header.
export const voiceChatWebhooks = Router();
voiceChatWebhooks.post("/livekit", express.raw({ type: () => true, limit: "64kb" }), async (req, res) => {
  if (!voiceChatsEnabled()) throw new AuthError(503, "webhooks_not_configured");
  const body: unknown = req.body;
  if (!Buffer.isBuffer(body) || !body.length) throw new AuthError(400, "invalid_webhook");
  let event;
  try {
    event = await new WebhookReceiver(env.LIVEKIT_API_KEY!, env.LIVEKIT_API_SECRET!)
      .receive(body.toString("utf8"), req.get("authorization"));
  } catch {
    throw new AuthError(401, "invalid_signature");
  }
  const postId = event.room?.name;
  const conversationId = dmCallConversation(postId);
  if (conversationId) {
    if (event.event === "participant_joined") scheduleDmCallSync(conversationId);
    else if (event.event === "participant_left" || event.event === "room_finished") scheduleDmCallSync(conversationId, true);
  } else if (postId && z.uuid().safeParse(postId).success) {
    if (event.event === "participant_joined" || event.event === "room_finished") scheduleSync(postId);
    else if (event.event === "participant_left") scheduleSync(postId, event.participant?.sid || undefined);
  }
  res.sendStatus(200);
});

/** Ends chats that nobody has been in for a while, so abandoned ones do not stay live. */
export function startVoiceChatSweeper() {
  if (!voiceChatsEnabled()) return () => {};
  let running = false;
  const sweep = async () => {
    if (running) return;
    running = true;
    try {
      await withSweepLock(VOICE_CHAT_SWEEP_LOCK, sweepVoiceChats);
    } catch (error) {
      console.error("voice chat sweep failed", error);
    } finally {
      running = false;
    }
  };
  const timer = setInterval(() => void sweep(), SWEEP_INTERVAL_MS);
  timer.unref();
  return () => clearInterval(timer);
}

async function sweepVoiceChats() {
  const open = await db.select({ postId: voiceChats.postId }).from(voiceChats)
    .where(isNull(voiceChats.endedAt))
    .limit(500);
  if (!open.length) return;
  const moderated = await db.select({ postId: voiceChats.postId }).from(voiceChats)
    .innerJoin(posts, eq(posts.id, voiceChats.postId))
    .innerJoin(users, eq(users.id, voiceChats.hostId))
    .where(and(isNull(voiceChats.endedAt), or(isNotNull(posts.hiddenAt), isNotNull(users.bannedAt))));
  for (const { postId } of moderated) await endChat(postId);
  const live = new Map((await rooms().listRooms(open.map(({ postId }) => postId)))
    .map((room) => [room.name, room.numParticipants]));
  await writeCounts(new Map(open.map(({ postId }) => [postId, live.get(postId) ?? 0])));
  for (const { postId } of open) {
    if (!live.get(postId)) continue;
    const participants = await liveParticipants(postId).catch(() => []);
    const ids = participants.map((participant) => participant.identity).filter((id) => z.uuid().safeParse(id).success);
    if (!ids.length) continue;
    const allowed = new Set((await db.select({ id: users.id }).from(users)
      .where(and(inArray(users.id, ids), isNull(users.bannedAt)))).map(({ id }) => id));
    for (const id of ids)
      if (!allowed.has(id)) await rooms().removeParticipant(postId, id).catch(() => undefined);
  }
  const expired = await db.select({ postId: voiceChats.postId }).from(voiceChats)
    .where(and(
      isNull(voiceChats.endedAt),
      eq(voiceChats.participantCount, 0),
      lt(voiceChats.emptySince, new Date(Date.now() - EMPTY_GRACE_MS)),
    ))
    .limit(100);
  for (const { postId } of expired) {
    const participants = await liveParticipants(postId).catch(() => null);
    if (participants === null) continue;
    if (participants.length) await writeCounts(new Map([[postId, participants.length]]));
    else await endChat(postId, { idleFor: EMPTY_GRACE_MS });
  }
}
