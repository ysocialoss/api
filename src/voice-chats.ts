import express, { Router } from "express";
import { and, eq, inArray, isNull, lt, notInArray, sql } from "drizzle-orm";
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
import { voiceChatAllowedSql } from "./post-data.ts";
import { publishLiveChange } from "./live-events.ts";
import { userSelection } from "./user-data.ts";

const TOKEN_TTL_SECONDS = 10 * 60;
// A chat nobody has been in for this long is over.
const EMPTY_GRACE_MS = 30_000;
const SWEEP_INTERVAL_MS = 10_000;

export const voiceChatsEnabled = () => Boolean(env.LIVEKIT_URL && env.LIVEKIT_API_KEY && env.LIVEKIT_API_SECRET);

// The REST API lives on the same host as the signalling socket unless LIVEKIT_API_URL says otherwise.
function apiUrl() {
  if (env.LIVEKIT_API_URL) return env.LIVEKIT_API_URL;
  const url = new URL(env.LIVEKIT_URL!);
  url.protocol = url.protocol === "wss:" ? "https:" : "http:";
  return url.origin;
}

let roomService: RoomServiceClient | undefined;
function rooms() {
  if (!voiceChatsEnabled()) throw new AuthError(503, "voice_chats_unavailable");
  roomService ??= new RoomServiceClient(apiUrl(), env.LIVEKIT_API_KEY, env.LIVEKIT_API_SECRET);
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

// Voice only: no camera, screen share or data messages. Host-muted people can only listen.
function grants(canSpeak: boolean) {
  return {
    canSubscribe: true,
    canPublish: canSpeak,
    canPublishSources: canSpeak ? [TrackSource.MICROPHONE] : [],
    canPublishData: false,
  };
}

async function liveParticipants(postId: string) {
  try {
    return await rooms().listParticipants(postId);
  } catch (error) {
    if ((error as { status?: number }).status === 404) return [];
    throw error;
  }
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

async function endChat(postId: string) {
  const ended = await db.transaction(async (tx) => {
    const rows = await tx.update(voiceChats)
      .set({ endedAt: new Date(), participantCount: 0 })
      .where(and(eq(voiceChats.postId, postId), isNull(voiceChats.endedAt)))
      .returning({ postId: voiceChats.postId });
    if (rows.length) await publishLiveChange(tx, [postId]);
    return rows.length > 0;
  });
  await closeVoiceChatRoom(postId);
  return ended;
}

async function syncCount(postId: string, leaving?: { sid: string }) {
  await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${postId}, 0))`);
    const participants = await liveParticipants(postId);
    const count = participants.filter((participant) => participant.sid !== leaving?.sid).length;
    const [current] = await tx.select({ count: voiceChats.participantCount, emptySince: voiceChats.emptySince })
      .from(voiceChats)
      .where(and(eq(voiceChats.postId, postId), isNull(voiceChats.endedAt)));
    if (!current) return;
    const unchanged = current.count === count && (count > 0 ? current.emptySince === null : current.emptySince !== null);
    if (unchanged) return;
    await tx.update(voiceChats)
      .set({
        participantCount: count,
        emptySince: count ? null : sql`coalesce(${voiceChats.emptySince}, now())`,
      })
      .where(eq(voiceChats.postId, postId));
    if (current.count !== count) await publishLiveChange(tx, [postId]);
  });
}

const router = Router();
router.use((_req, res, next) => {
  res.set("Cache-Control", "no-store");
  next();
});
router.use("/:postId", (req, _res, next) => {
  if (!z.uuid().safeParse(req.params.postId).success) throw new AuthError(400, "invalid_post_id");
  next();
});

router.get("/:postId", async (req, res) => {
  const viewerId = await readViewerId(req);
  const chat = await readChat(req.params.postId, viewerId);
  const identities = chat.endedAt || !voiceChatsEnabled()
    ? []
    : (await liveParticipants(chat.postId)).map((participant) => participant.identity);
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
  const [profile] = await db.select(userSelection).from(users).where(eq(users.id, user.id));
  const token = new AccessToken(env.LIVEKIT_API_KEY, env.LIVEKIT_API_SECRET, {
    identity: user.id,
    name: profile?.displayName || profile?.handle || "",
    metadata: JSON.stringify({ handle: profile?.handle ?? "", avatarUrl: profile?.avatarUrl ?? null }),
    attributes: chat.mutedIds.includes(user.id) ? { hostMuted: "1" } : {},
    ttl: TOKEN_TTL_SECONDS,
  });
  token.addGrant({
    room: chat.postId,
    roomJoin: true,
    ...grants(!chat.mutedIds.includes(user.id)),
    // Attributes (deafened, host mute, kick votes) are set by the server only.
    canUpdateOwnMetadata: false,
  });
  res.json({
    url: env.LIVEKIT_URL,
    token: await token.toJwt(),
    expiresAt: new Date(Date.now() + TOKEN_TTL_SECONDS * 1000).toISOString(),
  });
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

/** The host mutes someone for everyone. They stay muted when they rejoin. */
router.post("/:postId/mute/:userId", async (req, res) => {
  const user = await requireUser(req);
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
 * Anyone in the chat can vote to remove someone other than the host. More than half of the
 * other people in the room must agree, and at least two of them. Votes are shown on the
 * target as an attribute, so everyone sees the tally.
 */
router.post("/:postId/kick-vote/:userId", async (req, res) => {
  const user = await requireUser(req);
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
  const needed = Math.max(2, Math.floor(present.length / 2) + 1);
  if (present.length < needed) throw new AuthError(409, "vote_kick_unavailable");

  const voters = await db.transaction(async (tx) => {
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
  if (postId && z.uuid().safeParse(postId).success) {
    if (event.event === "participant_joined" || event.event === "participant_left")
      await syncCount(postId, event.event === "participant_left" && event.participant?.sid ? { sid: event.participant.sid } : undefined);
    else if (event.event === "room_finished")
      await syncCount(postId).catch(() => undefined);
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
      const open = await db.select({ postId: voiceChats.postId }).from(voiceChats)
        .where(isNull(voiceChats.endedAt))
        .limit(200);
      for (const { postId } of open) {
        try {
          await syncCount(postId);
        } catch (error) {
          console.error("voice chat count sync failed", error);
          continue;
        }
        const [expired] = await db.select({ postId: voiceChats.postId }).from(voiceChats)
          .where(and(
            eq(voiceChats.postId, postId),
            isNull(voiceChats.endedAt),
            eq(voiceChats.participantCount, 0),
            lt(voiceChats.emptySince, new Date(Date.now() - EMPTY_GRACE_MS)),
          ));
        if (expired) await endChat(postId);
      }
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
