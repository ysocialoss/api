import { Router } from "express";
import { desc, eq, gte, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { requireStaff, requireStaffWrite } from "./admin-access.ts";
import { AuthError } from "./auth/provider.ts";
import { env } from "./config.ts";
import { db } from "./db/index.ts";
import { moderationActivity, posts, users, voiceChats } from "./db/schema.ts";
import { endChat, probeVoiceServer, voiceChatsEnabled } from "./voice-chats.ts";

const chatFields = {
  postId: voiceChats.postId,
  title: posts.content,
  audience: voiceChats.audience,
  participantCount: voiceChats.participantCount,
  startedAt: voiceChats.startedAt,
  endedAt: voiceChats.endedAt,
  hidden: sql<boolean>`${posts.hiddenAt} is not null`,
  hostId: users.id,
  hostHandle: users.handle,
  hostName: users.displayName,
};

const chats = () => db.select(chatFields).from(voiceChats)
  .innerJoin(posts, eq(posts.id, voiceChats.postId))
  .innerJoin(users, eq(users.id, voiceChats.hostId));

const shape = (row: Awaited<ReturnType<typeof chats>>[number]) => ({
  postId: row.postId,
  title: row.title,
  audience: row.audience,
  participantCount: row.participantCount,
  startedAt: row.startedAt.toISOString(),
  endedAt: row.endedAt?.toISOString() ?? null,
  hidden: row.hidden,
  host: { id: row.hostId, handle: row.hostHandle, name: row.hostName },
});

const router = Router();
router.use((_req, res, next) => {
  res.set("Cache-Control", "no-store");
  next();
});

router.get("/", async (req, res) => {
  await requireStaff(req);
  const [server, live, recent] = await Promise.all([
    probeVoiceServer(),
    chats().where(isNull(voiceChats.endedAt))
      .orderBy(desc(voiceChats.participantCount), desc(voiceChats.startedAt)).limit(200),
    chats().where(gte(voiceChats.endedAt, sql`now() - interval '1 day'`))
      .orderBy(desc(voiceChats.endedAt)).limit(50),
  ]);
  res.json({
    available: voiceChatsEnabled(),
    server,
    maxParticipants: env.VOICE_CHAT_MAX_PARTICIPANTS,
    live: live.map(shape),
    recent: recent.map(shape),
  });
});

router.post("/:postId/end", async (req, res) => {
  const viewer = await requireStaffWrite(req);
  const postId = z.uuid().safeParse(req.params.postId);
  if (!postId.success) throw new AuthError(404, "voice_chat_not_found");
  const [chat] = await db.select({ endedAt: voiceChats.endedAt, hostHandle: users.handle })
    .from(voiceChats)
    .innerJoin(users, eq(users.id, voiceChats.hostId))
    .where(eq(voiceChats.postId, postId.data));
  if (!chat) throw new AuthError(404, "voice_chat_not_found");
  if (chat.endedAt) throw new AuthError(410, "voice_chat_ended");
  if (await endChat(postId.data)) {
    const [actor] = await db.select({ handle: users.handle }).from(users).where(eq(users.id, viewer.id));
    await db.insert(moderationActivity).values({
      actorId: viewer.id,
      actorHandle: actor?.handle ?? "",
      targetId: postId.data,
      targetHandle: chat.hostHandle,
      action: "endVoiceChat",
    });
  }
  res.sendStatus(204);
});

export default router;
