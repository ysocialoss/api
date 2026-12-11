import { limitUser } from "./rate-limits.ts";
import {
  postSelection,
  serializePost,
  reactionSelection,
  repostSelection,
  saveSelection,
  pollSelection,
  mutualFollowSql,
  repostVisibleSql,
  restrictedVoiceChatSql,
  visiblePost,
  voiceChatAllowedSql,
} from "./post-data.ts";
import { homeFeed } from "./feed-entries.ts";
import { notBlockedSql, requireNotBlocked } from "./blocks.ts";
import { Router, type Request } from "express";
import { alias } from "drizzle-orm/pg-core";
import {
  and,
  asc,
  desc,
  eq,
  gt,
  inArray,
  isNull,
  lt,
  ne,
  or,
  sql,
} from "drizzle-orm";
import { z } from "zod";
import { translateInput, translateText, translationEnabled } from "./translate.ts";
import { isDeepStrictEqual } from "node:util";
import { db } from "./db/index.ts";
import {
  postEdits,
  pollVotes,
  postLikes,
  notifications,
  postReposts,
  postSaves,
  postTopics,
  profilePins,
  posts,
  postImages,
  mediaDeletions,
  users,
  voiceChats,
  voiceChatInvitees,
} from "./db/schema.ts";
import { closeVoiceChatRoom, othersInRoom, voiceChatsEnabled } from "./voice-chats.ts";
import { requireUser, requireApprovedUser, readViewerId } from "./auth/request.ts";
import { AuthError } from "./auth/provider.ts";
import { userSelection } from "./user-data.ts";
import { recordNotification } from "./notification-events.ts";
import { parseTopicName, syncPostTopics } from "./topics.ts";
import { postFilterConditions, postMatchesSql, readPostFilters, readSearchQuery } from "./search.ts";
import { extractTopics } from "./topics-text.ts";
import { affectedPostIds, publishLiveChange, publishLivePost } from "./live-events.ts";
import { removePost } from "./post-removal.ts";
import { editPost, postContentSchema } from "./post-edit.ts";
import { maxPostImages } from "./post-images.ts";

import { syncMentions } from "./mentions.ts";
import { attachSelfReplies } from "./self-replies.ts";
import { easterEggGif, easterEggToken } from "./easter-egg.ts";
import { readGifSelection } from "./storage/klipy.ts";
import { pollDefinitionSchema } from "./poll-schema.ts";
import { flushMediaDeletions } from "./storage/media-lifecycle.ts";
import { readVoiceSelection } from "./storage/voice-selection.ts";
import { songExists } from "./songs.ts";
import { previewIconForPost, previewImageForPost, previewsForPost } from "./link-previews.ts";
import { readFeedContext, recordFeedEvent, type FeedContext } from "./ranking/events.ts";

const router = Router();

const voiceChatInputSchema = z.strictObject({
  audience: z.enum(["people", "friends", "public"]),
  inviteeIds: z.array(z.uuid().transform((id) => id.toLowerCase())).max(50).default([]),
}).refine(({ audience, inviteeIds }) => audience !== "people" || inviteeIds.length > 0);

const createSchema = postContentSchema
  .extend({
    content: postContentSchema.shape.content.default(""),
    clientId: z.uuid().optional(),
    attachmentIds: z.array(z.uuid().transform((id) => id.toLowerCase()))
      .max(maxPostImages)
      .refine((ids) => new Set(ids).size === ids.length)
      .default([]),
    gifToken: z.string().min(1).max(4096).optional(),
    voiceToken: z.string().min(1).max(4096).optional(),
    songId: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER).optional(),
    poll: pollDefinitionSchema.optional(),
    // Makes this a quote post: a new top-level post that embeds the quoted one.
    quotedPostId: z.uuid().optional(),
    // Makes this a live voice chat. The content is its title.
    voiceChat: voiceChatInputSchema.optional(),
  })
  .refine(({ content, gifToken, poll, voiceToken, songId, attachmentIds }) =>
    Boolean(content || gifToken || poll || voiceToken || songId || attachmentIds.length))
  // A voice chat is a titled post on its own: no media, song, poll or quote.
  .refine(({ voiceChat, content, gifToken, poll, voiceToken, songId, attachmentIds, quotedPostId }) =>
    !voiceChat || Boolean(content && !gifToken && !poll && !voiceToken && !songId && !attachmentIds.length && !quotedPostId));
const cursorSchema = z.strictObject({
  createdAt: z.iso.datetime(),
  id: z.uuid(),
});
export function readCursor(value: unknown) {
  if (value === undefined) return undefined;
  try {
    if (typeof value !== "string" || value.length > 512) throw new Error();
    return cursorSchema.parse(JSON.parse(Buffer.from(value, "base64url").toString("utf8")));
  } catch {
    throw new AuthError(400, "invalid_cursor");
  }
}
export async function findPost(id: string, viewerId: string | null = null) {
  const [post] = await db
    .select(postSelection(viewerId))
    .from(posts)
    .innerJoin(users, eq(users.id, posts.authorId))
    .where(and(eq(posts.id, id), isNull(users.bannedAt), isNull(posts.hiddenAt), voiceChatAllowedSql(viewerId)));
  if (!post) throw new AuthError(404, "post_not_found");
  return serializePost(post);
}
type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];
async function startVoiceChat(tx: Transaction, postId: string, hostId: string, input: z.infer<typeof voiceChatInputSchema>) {
  if (!voiceChatsEnabled()) throw new AuthError(503, "voice_chats_unavailable");
  const [live] = await tx.select({ postId: voiceChats.postId, participantCount: voiceChats.participantCount }).from(voiceChats)
    .where(and(eq(voiceChats.hostId, hostId), isNull(voiceChats.endedAt)))
    .for("update");
  if (live) {
    const others = (await othersInRoom(live.postId, hostId)) ?? live.participantCount;
    if (others > 0) throw new AuthError(409, "voice_chat_already_live");
    await tx.update(voiceChats).set({ endedAt: new Date(), participantCount: 0 }).where(eq(voiceChats.postId, live.postId));
    await publishLiveChange(tx, [live.postId]);
    void closeVoiceChatRoom(live.postId);
  }
  await tx.insert(voiceChats).values({ postId, hostId, audience: input.audience });
  if (input.audience !== "people") return;
  // Only approved, unbanned people who have not blocked the host (or been blocked) are invited.
  const invitees = await tx.select({ id: users.id }).from(users).where(and(
    inArray(users.id, input.inviteeIds),
    ne(users.id, hostId),
    isNull(users.bannedAt),
    sql`${users.approvedAt} is not null`,
    notBlockedSql(hostId, users.id),
  ));
  if (!invitees.length) throw new AuthError(400, "invalid_voice_chat_invitees");
  await tx.insert(voiceChatInvitees).values(invitees.map(({ id }) => ({ postId, userId: id })));
  for (const { id } of invitees)
    await recordNotification(tx, { recipientId: id, actorId: hostId, kind: "voice_chat_invite", postId, subject: postId });
}
async function createPost({
  userId,
  input,
  parentId = null,
  quotedPostId = null,
  context = null,
}: {
  userId: string;
  input: z.infer<typeof createSchema>;
  parentId?: string | null;
  quotedPostId?: string | null;
  context?: FeedContext | null;
}) {
  const selection = !input.gifToken
    ? null
    : input.gifToken === easterEggToken
      ? { gif: easterEggGif, expires: Infinity }
      : readGifSelection(input.gifToken, userId);
  const gif = selection?.gif ?? null;
  const voiceSelection = input.voiceToken ? readVoiceSelection(input.voiceToken, userId) : null;
  const voice = voiceSelection?.voice ?? null;
  const songId = input.songId ?? null;
  if (songId !== null && !(await songExists(songId))) throw new AuthError(400, "invalid_song_selection");
  const id = await db.transaction(async (tx) => {
    // Lock the staged upload against the cleanup worker. Only one post may claim it.
    const [pendingVoice] = voice ? await tx.select().from(mediaDeletions)
      .where(eq(mediaDeletions.key, voice.key)).for("update") : [];
    let parentAuthor: string | undefined;
    if (parentId) {
      const [parent] = await tx
        .select({ id: posts.id, authorId: posts.authorId })
        .from(posts)
        .where(and(eq(posts.id, parentId), visiblePost, sql`not ${restrictedVoiceChatSql()}`))
        .for("key share");
      if (!parent) throw new AuthError(404, "post_not_found");
      await requireNotBlocked(tx, userId, parent.authorId);
      parentAuthor = parent.authorId;
    }
    let quotedAuthor: string | undefined;
    // A retried quote may outlive its original; then only the saved copy can answer.
    let quotedGone = false;
    if (quotedPostId) {
      const [quoted] = await tx
        .select({ id: posts.id, authorId: posts.authorId })
        .from(posts)
        .where(and(eq(posts.id, quotedPostId), visiblePost, sql`not ${restrictedVoiceChatSql()}`))
        .for("key share");
      if (quoted) await requireNotBlocked(tx, userId, quoted.authorId);
      if (quoted) quotedAuthor = quoted.authorId;
      else quotedGone = true;
    }
    // An expired selection can confirm an earlier successful write by client ID.
    const expired = Boolean((selection && selection.expires < Date.now()) ||
      (voiceSelection && (voiceSelection.expires < Date.now() || !pendingVoice || pendingVoice.availableAt.getTime() <= Date.now())));
    const [saved] = expired || quotedGone
      ? []
      : await tx
          .insert(posts)
          .values({
            id: input.clientId,
            authorId: userId,
            content: input.content,
            gif,
            voice,
            songId,
            imageIds: input.attachmentIds,
            poll: input.poll,
            parentId,
            quotedPostId,
            isQuote: quotedPostId !== null,
          })
          .onConflictDoNothing({ target: posts.id })
          .returning({ id: posts.id });
    if (saved) {
      if (input.attachmentIds.length) {
        const claimable = and(
          inArray(postImages.id, input.attachmentIds),
          eq(postImages.uploaderId, userId),
          isNull(postImages.postId),
          gt(postImages.expiresAt, new Date()),
        );
        const images = await tx.select({ id: postImages.id }).from(postImages)
          .where(claimable).orderBy(postImages.id).for("update");
        if (images.length !== input.attachmentIds.length)
          throw new AuthError(400, "invalid_post_image_selection");
        await tx.update(postImages).set({ postId: saved.id, draftId: null })
          .where(inArray(postImages.id, images.map(({ id }) => id)));
      }
      if (voice) await tx.delete(mediaDeletions).where(eq(mediaDeletions.key, voice.key));
      const restricted = Boolean(input.voiceChat && input.voiceChat.audience !== "public");
      if (input.voiceChat) await startVoiceChat(tx, saved.id, userId, input.voiceChat);
      // Restricted voice chats stay quiet: no mention alerts, topics or live feed inserts
      // that could reach people outside their audience.
      await syncMentions(tx, saved.id, restricted ? null : userId, input.content);
      if (!restricted) {
        await syncPostTopics(tx, saved.id, input.content);
        await publishLivePost(tx, {
          id: saved.id,
          parentId,
          authorId: userId,
          topics: extractTopics(input.content),
        });
      }
      await publishLiveChange(tx, await affectedPostIds(tx, saved.id));
      if (parentId && parentAuthor)
        await recordFeedEvent(tx, { userId, type: "reply", postId: parentId, authorId: parentAuthor, context });
      if (quotedPostId && quotedAuthor)
        await recordFeedEvent(tx, { userId, type: "quote", postId: quotedPostId, authorId: quotedAuthor, context });
      if (parentAuthor)
        await recordNotification(tx, {
          recipientId: parentAuthor,
          actorId: userId,
          kind: "reply",
          postId: saved.id,
          subject: saved.id,
        });
      if (quotedAuthor && quotedAuthor !== userId) {
        // A mention alert already covers this quote if the recipient received one.
        const [mentioned] = await tx
          .select({ id: notifications.id })
          .from(notifications)
          .where(and(
            eq(notifications.recipientId, quotedAuthor),
            eq(notifications.actorId, userId),
            eq(notifications.kind, "mention"),
            eq(notifications.subject, saved.id),
          ))
          .limit(1);
        if (!mentioned)
          await recordNotification(tx, {
            recipientId: quotedAuthor,
            actorId: userId,
            kind: "quote",
            postId: saved.id,
            subject: saved.id,
          });
      }
      return saved.id;
    }
    if (!input.clientId) {
      if (quotedGone) throw new AuthError(404, "post_not_found");
      if (expired) throw new AuthError(400, voice ? "invalid_voice_selection" : "invalid_gif_selection");
      throw new Error("Post ID collision");
    }
    const [existing] = await tx
      .select({
        id: posts.id,
        authorId: posts.authorId,
        parentId: posts.parentId,
        quotedPostId: posts.quotedPostId,
        isQuote: posts.isQuote,
        content: posts.content,
        gif: posts.gif,
        voice: posts.voice,
        songId: posts.songId,
        imageIds: posts.imageIds,
        poll: posts.poll,
      })
      .from(posts)
      .where(eq(posts.id, input.clientId));
    if (!existing && quotedGone) throw new AuthError(404, "post_not_found");
    const savedPoll = existing?.poll;
    if (
      !existing ||
      existing.authorId !== userId ||
      existing.parentId !== parentId ||
      // A quote whose original was deleted since keeps its flag but loses the link.
      existing.isQuote !== (quotedPostId !== null) ||
      (existing.quotedPostId !== null && existing.quotedPostId !== quotedPostId) ||
      existing.content !== input.content ||
      existing.gif?.url !== gif?.url ||
      existing.voice?.key !== voice?.key ||
      existing.songId !== songId ||
      !isDeepStrictEqual(existing.imageIds, input.attachmentIds) ||
      savedPoll?.title !== input.poll?.title ||
      savedPoll?.anonymous !== input.poll?.anonymous ||
      !isDeepStrictEqual(savedPoll?.options, input.poll?.options)
    )
      throw expired
        ? new AuthError(400, voice ? "invalid_voice_selection" : "invalid_gif_selection")
        : new AuthError(409, "post_id_conflict");
    return existing.id;
  });
  return findPost(id, userId);
}
router.use((_req, res, next) => {
  res.set("Cache-Control", "no-store");
  next();
});
// For each reply in `page`, the posts above it, root first.
async function loadAncestors(
  page: { id: string; parentId: string | null }[],
  viewerId: string | null,
) {
  const replyIds = page.filter((row) => row.parentId).map((row) => row.id);
  const result = new Map<string, ReturnType<typeof serializePost>[]>();
  if (!replyIds.length) return result;
  const chains = await db.execute<{ origin: string; id: string }>(sql`
    with recursive chain as (
      select id as origin, parent_id as id, 1 as depth
      from posts where id in (${sql.join(
        replyIds.map((id) => sql`${id}::uuid`),
        sql`, `,
      )}) and parent_id is not null
      union all
      select c.origin, p.parent_id, c.depth + 1
      from chain c join posts p on p.id = c.id
      where p.parent_id is not null and c.depth < 100
    )
    select origin, id from chain order by origin, depth desc
  `);
  const ancestorRows = await db
    .select(postSelection(viewerId))
    .from(posts)
    .innerJoin(users, eq(users.id, posts.authorId))
    .where(and(isNull(users.bannedAt), isNull(posts.hiddenAt), voiceChatAllowedSql(viewerId), inArray(posts.id, [...new Set(chains.rows.map((row) => row.id))])));
  const byId = new Map(ancestorRows.map((row) => [row.id, serializePost(row)]));
  for (const { origin, id } of chains.rows) {
    const found = byId.get(id);
    if (found) result.set(origin, [...(result.get(origin) ?? []), found]);
  }
  return result;
}
const listPosts: import("express").RequestHandler = async (req, res) => {
  const parentId =
    typeof req.params.id === "string" ? req.params.id : undefined;
  if (parentId) await findPost(parentId);
  const viewerId = await readViewerId(req);
  const topic =
    !parentId && req.query.topic !== undefined
      ? parseTopicName(req.query.topic)
      : undefined;
  const search =
    !parentId && req.query.q !== undefined
      ? readSearchQuery(req.query.q)
      : undefined;
  const filters = parentId ? undefined : readPostFilters(req.query);
  const textSearch = search?.usable ? search : undefined;
  const searching = textSearch !== undefined || filters?.active === true;
  const oldestFirst = searching && filters?.sort === "oldest";
  const cursor = readCursor(req.query.cursor);
  if (search && !search.usable && !searching) {
    res.json({
      repostedBy: {},
      posts: [],
      nextCursor: null,
      serverNow: new Date().toISOString(),
    });
    return;
  }
  if (!parentId && !topic && !searching) {
    const feed = await homeFeed(viewerId, cursor && { createdAt: cursor.createdAt, id: cursor.id }, 20);
    res.json({ ...feed, serverNow: new Date().toISOString() });
    return;
  }
  const rows = await db
    .select(postSelection(viewerId))
    .from(posts)
    .innerJoin(users, eq(users.id, posts.authorId))
    .where(
      and(
        isNull(users.bannedAt),
        isNull(posts.hiddenAt),
        voiceChatAllowedSql(viewerId),
        notBlockedSql(viewerId, posts.authorId),
        parentId ? eq(posts.parentId, parentId) : undefined,
        textSearch ? postMatchesSql(textSearch) : undefined,
        ...(filters && searching ? postFilterConditions(filters) : []),
        topic
          ? inArray(
              posts.id,
              db
                .select({ id: postTopics.postId })
                .from(postTopics)
                .where(eq(postTopics.topic, topic)),
            )
          : undefined,
        cursor
          ? or(
              (oldestFirst ? gt : lt)(posts.createdAt, new Date(cursor.createdAt)),
              and(
                eq(posts.createdAt, new Date(cursor.createdAt)),
                (oldestFirst ? gt : lt)(posts.id, cursor.id),
              ),
            )
          : undefined,
      ),
    )
    .orderBy(
      ...(oldestFirst
        ? [asc(posts.createdAt), asc(posts.id)]
        : [desc(posts.createdAt), desc(posts.id)]),
    )
    .limit(21);
  const page = rows.slice(0, 20);
  const last = page.at(-1);
  // A topic lists replies next to posts; send the chain above each reply so
  // clients can show it in context instead of as a stray post.
  const ancestors = topic || searching ? await loadAncestors(page, viewerId) : undefined;
  res.json({
    repostedBy: {},
    posts: (
      await attachSelfReplies(
        page.map((row) => serializePost(row)),
        viewerId,
      )
    ).map((post) =>
      ancestors ? { ...post, ancestors: ancestors.get(post.id) ?? [] } : post,
    ),
    nextCursor:
      rows.length > 20 && last
        ? Buffer.from(
            JSON.stringify({
              createdAt: last.createdAt.toISOString(),
              id: last.id,
            }),
          ).toString("base64url")
        : null,
    serverNow: new Date().toISOString(),
  });
};
router.get("/", listPosts);
router.get("/poll-results", async (req, res) => {
  const parsed = z.strictObject({
    ids: z.string().max(50 * 37).transform((value) => value.split(","))
      .pipe(z.array(z.uuid()).min(1).max(50)),
  }).safeParse(req.query);
  if (!parsed.success) throw new AuthError(400, "invalid_post_id");

  const viewerId = await readViewerId(req);
  const results = await db
    .select({ id: posts.id, poll: pollSelection(viewerId) })
    .from(posts)
    .where(and(inArray(posts.id, parsed.data.ids), visiblePost, sql`${posts.poll} is not null`));
  res.json({ viewerId, results });
});
router.get("/states", async (req, res) => {
  const parsed = z.strictObject({
    ids: z.string().max(50 * 37).transform((value) => value.split(","))
      .pipe(z.array(z.uuid()).min(1).max(50)),
  }).safeParse(req.query);
  if (!parsed.success) throw new AuthError(400, "invalid_post_id");
  const viewerId = await readViewerId(req);
  const rows = await db
    .select({ ...postSelection(viewerId), hidden: sql<boolean>`${users.bannedAt} is not null or ${posts.hiddenAt} is not null` })
    .from(posts)
    .innerJoin(users, eq(users.id, posts.authorId))
    .where(and(inArray(posts.id, parsed.data.ids), voiceChatAllowedSql(viewerId)));
  res.json({
    viewerId,
    posts: rows.flatMap(({ hidden, ...row }) => hidden ? [] : [serializePost(row)]),
    hiddenIds: rows.filter((row) => row.hidden).map((row) => row.id),
  });
});
router.post("/", async (req, res) => {
  const user = await requireUser(req);
  await limitUser("post_create", user.id);
  const parsed = createSchema.safeParse(req.body);
  if (!parsed.success) throw new AuthError(400, "invalid_content");
  res.status(201).json({
    post: await createPost({
      userId: user.id,
      input: parsed.data,
      quotedPostId: parsed.data.quotedPostId ?? null,
      context: readFeedContext(req),
    }),
    serverNow: new Date().toISOString(),
  });
});
router.get("/saved", async (req, res) => {
  const { id: viewerId } = await requireApprovedUser(req);
  let cursor: z.infer<typeof cursorSchema> | undefined;
  if (req.query.cursor !== undefined) {
    try {
      if (typeof req.query.cursor !== "string" || req.query.cursor.length > 512) throw new Error();
      cursor = cursorSchema.parse(JSON.parse(Buffer.from(req.query.cursor, "base64url").toString("utf8")));
    } catch {
      throw new AuthError(400, "invalid_cursor");
    }
  }
  const rows = await db
    .select({ ...postSelection(viewerId), savedAt: postSaves.createdAt })
    .from(postSaves)
    .innerJoin(posts, eq(posts.id, postSaves.postId))
    .innerJoin(users, eq(users.id, posts.authorId))
    .where(
      and(
        eq(postSaves.userId, viewerId),
        isNull(users.bannedAt),
        isNull(posts.hiddenAt),
        voiceChatAllowedSql(viewerId),
        notBlockedSql(viewerId, posts.authorId),
        cursor
          ? or(
              lt(postSaves.createdAt, new Date(cursor.createdAt)),
              and(eq(postSaves.createdAt, new Date(cursor.createdAt)), lt(postSaves.postId, cursor.id)),
            )
          : undefined,
      ),
    )
    .orderBy(desc(postSaves.createdAt), desc(postSaves.postId))
    .limit(21);
  const page = rows.slice(0, 20);
  const last = page.at(-1);
  res.json({
    repostedBy: {},
    posts: page.map(({ savedAt: _savedAt, ...row }) => serializePost(row)),
    nextCursor:
      rows.length > 20 && last
        ? Buffer.from(JSON.stringify({ createdAt: last.savedAt.toISOString(), id: last.id })).toString("base64url")
        : null,
    serverNow: new Date().toISOString(),
  });
});
router.use("/:id", (req, _res, next) => {
  if (!z.uuid().safeParse(req.params.id).success)
    throw new AuthError(400, "invalid_post_id");
  next();
});
router.get("/:id", async (req, res) => {
  res.json({
    post: await findPost(req.params.id, await readViewerId(req)),
    serverNow: new Date().toISOString(),
  });
});
async function postContent(id: string, viewerId: string | null) {
  const [post] = await db
    .select({ content: posts.content })
    .from(posts)
    .where(and(eq(posts.id, id), visiblePost, voiceChatAllowedSql(viewerId)));
  if (!post) throw new AuthError(404, "post_not_found");
  return post.content;
}
router.post("/:id/translate", async (req, res) => {
  const viewer = await requireApprovedUser(req);
  const input = translateInput.safeParse(req.body);
  if (!input.success) throw new AuthError(400, "invalid_translation");
  if (!translationEnabled()) throw new AuthError(503, "translate_unavailable");
  const content = await postContent(req.params.id, viewer.id);
  res.set("Cache-Control", "no-store");
  res.json(await translateText(content, input.data.target, viewer.id));
});
router.get("/:id/link-previews", async (req, res) => {
  const offset = req.query.offset ?? "0";
  if (typeof offset !== "string" || !/^\d{1,4}$/.test(offset))
    throw new AuthError(400, "invalid_cursor");
  const content = await postContent(req.params.id, await readViewerId(req));
  res.json(await previewsForPost(content, Number(offset)));
});
const previewAssetHeaders = {
  "Cache-Control": "no-store",
  "Cross-Origin-Resource-Policy": "same-origin",
  "X-Content-Type-Options": "nosniff",
};
router.get("/:id/link-preview-image/:key", async (req, res) => {
  if (!/^[0-9a-f]{64}$/.test(req.params.key)) {
    res.sendStatus(404);
    return;
  }
  const content = await postContent(req.params.id, await readViewerId(req));
  const image = await previewImageForPost(content, req.params.key);
  if (!image) {
    res.sendStatus(404);
    return;
  }
  res.set(previewAssetHeaders).type("image/webp").send(image);
});
router.get("/:id/link-preview-icon/:key", async (req, res) => {
  if (!/^[0-9a-f]{64}$/.test(req.params.key)) {
    res.sendStatus(404);
    return;
  }
  const icon = await previewIconForPost(await postContent(req.params.id, await readViewerId(req)), req.params.key);
  if (!icon) {
    res.sendStatus(404);
    return;
  }
  // A directly opened SVG has an opaque origin and cannot execute or fetch resources.
  res.set({
    ...previewAssetHeaders,
    "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox",
  }).type(icon.type).send(icon.body);
});
const THREAD_MAX_DEPTH = 12;
const THREAD_MAX_REPLIES = 300;
// Full conversation around a post: the chain above it (root first) and every
// nested reply below it (shallowest first, then oldest first), so clients can
// render a collapsible tree without one request per level.
router.get("/:id/thread", async (req, res) => {
  const id = req.params.id;
  const viewerId = await readViewerId(req);
  const post = await findPost(id, viewerId);
  const [ancestorRows, descendantRows] = await Promise.all([
    db.execute<{ id: string }>(sql`
      with recursive chain as (
        select id, parent_id, 0 as depth from posts where id = ${id}
        union all
        select p.id, p.parent_id, c.depth + 1
        from posts p join chain c on p.id = c.parent_id
        where c.depth < 100
      )
      select id from chain where depth > 0 order by depth desc
    `),
    db.execute<{ id: string }>(sql`
      with recursive tree as (
        select p0.id, 1 as depth from posts p0 where p0.parent_id = ${id}
          ${viewerId ? sql`and ${notBlockedSql(viewerId, sql`p0.author_id`)}` : sql``}
        union all
        select p.id, t.depth + 1
        from posts p join tree t on p.parent_id = t.id
        where t.depth < ${THREAD_MAX_DEPTH}
          ${viewerId ? sql`and ${notBlockedSql(viewerId, sql`p.author_id`)}` : sql``}
      )
      select t.id from tree t join posts p on p.id = t.id
      join users u on u.id = p.author_id and u.banned_at is null
      where p.hidden_at is null
      order by t.depth, p.created_at, p.id
      limit ${THREAD_MAX_REPLIES + 1}
    `),
  ]);
  const ancestorIds = ancestorRows.rows.map((row) => row.id);
  const truncated = descendantRows.rows.length > THREAD_MAX_REPLIES;
  const descendantIds = descendantRows.rows
    .slice(0, THREAD_MAX_REPLIES)
    .map((row) => row.id);
  const wanted = [...ancestorIds, ...descendantIds];
  const rows = wanted.length
    ? await db
        .select(postSelection(viewerId))
        .from(posts)
        .innerJoin(users, eq(users.id, posts.authorId))
        .where(and(inArray(posts.id, wanted), isNull(users.bannedAt), isNull(posts.hiddenAt), voiceChatAllowedSql(viewerId)))
    : [];
  const byId = new Map(rows.map((row) => [row.id, serializePost(row)]));
  const pick = (ids: string[]) =>
    ids.flatMap((postId) => {
      const found = byId.get(postId);
      return found ? [found] : [];
    });
  res.json({
    post,
    ancestors: pick(ancestorIds),
    replies: pick(descendantIds),
    truncated,
    serverNow: new Date().toISOString(),
  });
});
// Edit history, newest version first (the current text is the first entry).
router.get("/:id/edits", async (req, res) => {
  const post = await findPost(req.params.id);
  const earlier = await db
    .select({ content: postEdits.content, at: postEdits.versionAt })
    .from(postEdits)
    .where(eq(postEdits.postId, post.id))
    .orderBy(desc(postEdits.versionAt));
  res.json({
    versions: [
      { content: post.content, at: post.editedAt ?? post.createdAt },
      ...earlier,
    ],
  });
});
router.get("/:id/replies", listPosts);
const pollOptionSchema = z.number().int().min(0).max(5);
router.put("/:id/poll/vote", async (req, res) => {
  const user = await requireUser(req);
  await limitUser("reaction", user.id);
  const parsed = z.strictObject({ optionIndex: pollOptionSchema }).safeParse(req.body);
  if (!parsed.success) throw new AuthError(400, "invalid_poll_option");
  const postId = req.params.id;
  const { optionIndex } = parsed.data;
  const poll = await db.transaction(async (tx) => {
    const [post] = await tx
      .select({ poll: posts.poll, authorId: posts.authorId })
      .from(posts)
      .where(and(eq(posts.id, postId), visiblePost))
      .for("update");
    if (!post?.poll) throw new AuthError(404, "poll_not_found");
    if (optionIndex >= post.poll.options.length)
      throw new AuthError(400, "invalid_poll_option");

    const [vote] = await tx
      .insert(pollVotes)
      .values({ postId, userId: user.id, optionIndex })
      .onConflictDoUpdate({
        target: [pollVotes.postId, pollVotes.userId],
        set: { optionIndex },
      })
      .returning({ inserted: sql<boolean>`(xmax = 0)` });
    if (vote?.inserted)
      await recordFeedEvent(tx, { userId: user.id, type: "poll_vote", postId, authorId: post.authorId, context: readFeedContext(req) });

    await publishLiveChange(tx, [postId]);
    const [result] = await tx
      .select({ poll: pollSelection(user.id) })
      .from(posts)
      .where(eq(posts.id, postId));
    return result.poll;
  });
  res.json({ poll });
});
router.get("/:id/poll/voters", async (req, res) => {
  const parsed = z.strictObject({
    option: z.preprocess(
      (value) => typeof value === "string" ? [value] : value,
      z.array(z.string().regex(/^[0-5]$/).transform(Number)).min(1).max(6).optional(),
    ),
    cursor: z.uuid().optional(),
  }).safeParse(req.query);
  if (!parsed.success) throw new AuthError(400, "invalid_poll_option");
  const { option: selectedOptions, cursor } = parsed.data;
  const [post] = await db
    .select({ poll: posts.poll })
    .from(posts)
    .where(and(eq(posts.id, req.params.id), visiblePost));
  if (!post?.poll) throw new AuthError(404, "poll_not_found");
  if (post.poll.anonymous) throw new AuthError(403, "poll_is_anonymous");
  const { options } = post.poll;
  if (selectedOptions?.some((index) => index >= options.length))
    throw new AuthError(400, "invalid_poll_option");

  const rows = await db
    .select({ ...userSelection, optionIndex: pollVotes.optionIndex })
    .from(pollVotes)
    .innerJoin(users, eq(users.id, pollVotes.userId))
    .where(and(
      eq(pollVotes.postId, req.params.id),
      selectedOptions ? inArray(pollVotes.optionIndex, selectedOptions) : undefined,
      cursor ? gt(pollVotes.userId, cursor) : undefined,
    ))
    .orderBy(asc(pollVotes.userId))
    .limit(51);
  const page = rows.slice(0, 50);
  res.json({
    users: page.map(({ optionIndex, ...user }) => ({
      ...user,
      optionLabel: options[optionIndex],
    })),
    nextCursor: rows.length > 50 ? (page.at(-1)?.id ?? null) : null,
  });
});
router.get("/:id/activity", async (req, res) => {
  const query = z
    .object({
      type: z.enum(["likes", "reposts", "quotes"]),
      cursor: z.uuid().optional(),
    })
    .safeParse(req.query);
  if (!query.success) throw new AuthError(400, "invalid_activity_query");
  await findPost(req.params.id, await readViewerId(req));
  const { type, cursor } = query.data;
  const rows =
    type === "quotes"
      ? await db
          .select({ ...userSelection, quoteId: posts.id })
          .from(posts)
          .innerJoin(users, eq(users.id, posts.authorId))
          .where(and(eq(posts.quotedPostId, req.params.id), isNull(users.bannedAt), isNull(posts.hiddenAt),
            cursor ? gt(posts.id, cursor) : undefined))
          .orderBy(asc(posts.id))
          .limit(51)
      : type === "likes"
        ? await db
            .select(userSelection)
            .from(postLikes)
            .innerJoin(users, eq(users.id, postLikes.userId))
            .where(and(eq(postLikes.postId, req.params.id), cursor ? gt(postLikes.userId, cursor) : undefined))
            .orderBy(asc(postLikes.userId))
            .limit(51)
        : await db
            .select(userSelection)
            .from(alias(postReposts, "r"))
            .innerJoin(users, eq(users.id, sql`r.user_id`))
            .where(
              and(
                sql`r.post_id = ${req.params.id}`,
                // Friends-only reposts are listed only to the reposter and their friends.
                repostVisibleSql(await readViewerId(req)),
                cursor ? sql`r.user_id > ${cursor}` : undefined,
              ),
            )
            .orderBy(sql`r.user_id`)
            .limit(51);
  const page = rows.slice(0, 50);
  // Quotes page by the quote's own id, the others by user id.
  const last = page.at(-1);
  const pageKey = last && "quoteId" in last ? (last.quoteId as string) : last?.id;
  res.json({
    users: page,
    nextCursor: rows.length > 50 ? (pageKey ?? null) : null,
  });
});
router.post("/:id/replies", async (req, res) => {
  const user = await requireUser(req);
  await limitUser("post_create", user.id);
  const parsed = createSchema.safeParse(req.body);
  // Quotes and voice chats are top-level posts, never replies.
  if (!parsed.success || parsed.data.quotedPostId || parsed.data.voiceChat)
    throw new AuthError(400, "invalid_content");
  res.status(201).json({
    post: await createPost({
      userId: user.id,
      input: parsed.data,
      parentId: req.params.id,
      context: readFeedContext(req),
    }),
    serverNow: new Date().toISOString(),
  });
});
async function setLike(req: Request, liked: boolean) {
  const user = await requireUser(req);
  await limitUser("reaction", user.id);
  const parsedId = z.uuid().safeParse(req.params.id);
  if (!parsedId.success) throw new AuthError(400, "invalid_post_id");
  const id = parsedId.data;
  return db.transaction(async (tx) => {
    // Serialize writes to this post, so retries and concurrent likes return a consistent count.
    const [post] = await tx
      .select({ id: posts.id, authorId: posts.authorId })
      .from(posts)
      .where(and(eq(posts.id, id), visiblePost, voiceChatAllowedSql(user.id)))
      .for("update");
    if (!post) throw new AuthError(404, "post_not_found");
    if (liked) await requireNotBlocked(tx, user.id, post.authorId);
    if (liked) {
      const [inserted] = await tx
        .insert(postLikes)
        .values({ postId: id, userId: user.id })
        .onConflictDoNothing()
        .returning();
      if (inserted) {
        await recordFeedEvent(tx, { userId: user.id, type: "like", postId: id, authorId: post.authorId, context: readFeedContext(req) });
        await recordNotification(tx, {
          recipientId: post.authorId,
          actorId: user.id,
          kind: "like",
          postId: id,
          subject: id,
        });
      }
    } else {
      const [removed] = await tx
        .delete(postLikes)
        .where(and(eq(postLikes.postId, id), eq(postLikes.userId, user.id)))
        .returning({ postId: postLikes.postId });
      if (removed)
        await recordFeedEvent(tx, { userId: user.id, type: "unlike", postId: id, authorId: post.authorId, context: readFeedContext(req) });
    }
    await publishLiveChange(tx, [id]);
    const [state] = await tx
      .select(reactionSelection(user.id))
      .from(posts)
      .where(eq(posts.id, id));
    return state;
  });
}
router.put("/:id/like", async (req, res) => {
  res.json(await setLike(req, true));
});
router.delete("/:id/like", async (req, res) => {
  res.json(await setLike(req, false));
});
const repostBodySchema = z.strictObject({
  audience: z.enum(["public", "friends"]).default("public"),
});
async function setRepost(req: Request, reposted: boolean) {
  const user = await requireUser(req);
  await limitUser("reaction", user.id);
  const parsedId = z.uuid().safeParse(req.params.id);
  if (!parsedId.success) throw new AuthError(400, "invalid_post_id");
  const id = parsedId.data;
  const body = repostBodySchema.safeParse(reposted ? (req.body ?? {}) : {});
  if (!body.success) throw new AuthError(400, "invalid_repost");
  const { audience } = body.data;
  return db.transaction(async (tx) => {
    const [post] = await tx
      .select({ id: posts.id, authorId: posts.authorId, parentId: posts.parentId })
      .from(posts)
      .where(and(eq(posts.id, id), visiblePost, sql`not ${restrictedVoiceChatSql()}`))
      .for("update");
    if (!post) throw new AuthError(404, "post_not_found");
    if (reposted) await requireNotBlocked(tx, user.id, post.authorId);
    if (reposted) {
      // Reposting again with another audience switches the existing repost.
      const [changed] = await tx
        .insert(postReposts)
        .values({ postId: id, userId: user.id, audience })
        .onConflictDoUpdate({
          target: [postReposts.postId, postReposts.userId],
          set: { audience },
          setWhere: ne(postReposts.audience, audience),
        })
        .returning({ audience: postReposts.audience, inserted: sql<boolean>`(xmax = 0)` });
      if (changed?.inserted)
        await recordFeedEvent(tx, { userId: user.id, type: "repost", postId: id, authorId: post.authorId, context: readFeedContext(req) });
      // A friends-only repost must not tell a stranger about it.
      const [{ friends }] = (
        await tx.execute<{ friends: boolean }>(
          sql`select ${mutualFollowSql(user.id, sql`${post.authorId}::uuid`)} as friends`,
        )
      ).rows;
      const kind = audience === "public" ? "repost" : "friends_repost";
      const visible = audience === "public" || friends;
      if (changed || !visible)
        await tx
          .delete(notifications)
          .where(
            and(
              eq(notifications.recipientId, post.authorId),
              eq(notifications.actorId, user.id),
              inArray(notifications.kind, visible
                ? [kind === "repost" ? "friends_repost" : "repost"]
                : ["repost", "friends_repost"]),
              eq(notifications.subject, id),
            ),
          );
      if (visible && changed)
        await recordNotification(tx, {
          recipientId: post.authorId,
          actorId: user.id,
          kind,
          postId: id,
          subject: id,
        });
    } else {
      const [removed] = await tx
        .delete(postReposts)
        .where(
          and(eq(postReposts.postId, id), eq(postReposts.userId, user.id)),
        )
        .returning({ postId: postReposts.postId });
      if (removed)
        await recordFeedEvent(tx, { userId: user.id, type: "unrepost", postId: id, authorId: post.authorId, context: readFeedContext(req) });
    }
    await publishLiveChange(tx, [id]);
    if (reposted)
      await publishLivePost(tx, {
        id,
        parentId: post.parentId,
        authorId: user.id,
        topics: [],
        reposted: true,
      });
    const [state] = await tx
      .select(repostSelection(user.id))
      .from(posts)
      .where(eq(posts.id, id));
    return state;
  });
}
router.put("/:id/repost", async (req, res) => {
  res.json(await setRepost(req, true));
});
router.delete("/:id/repost", async (req, res) => {
  res.json(await setRepost(req, false));
});
async function setSave(req: Request, saved: boolean) {
  const user = await requireUser(req);
  await limitUser("reaction", user.id);
  const parsedId = z.uuid().safeParse(req.params.id);
  if (!parsedId.success) throw new AuthError(400, "invalid_post_id");
  const id = parsedId.data;
  return db.transaction(async (tx) => {
    const [post] = await tx
      .select({ id: posts.id, authorId: posts.authorId })
      .from(posts)
      .where(and(eq(posts.id, id), visiblePost, voiceChatAllowedSql(user.id)))
      .for("key share");
    if (!post) throw new AuthError(404, "post_not_found");
    if (saved) {
      await requireNotBlocked(tx, user.id, post.authorId);
      const [inserted] = await tx.insert(postSaves).values({ postId: id, userId: user.id }).onConflictDoNothing()
        .returning({ postId: postSaves.postId });
      if (inserted)
        await recordFeedEvent(tx, { userId: user.id, type: "save", postId: id, authorId: post.authorId, context: readFeedContext(req) });
    } else {
      const [removed] = await tx.delete(postSaves).where(and(eq(postSaves.postId, id), eq(postSaves.userId, user.id)))
        .returning({ postId: postSaves.postId });
      if (removed)
        await recordFeedEvent(tx, { userId: user.id, type: "unsave", postId: id, authorId: post.authorId, context: readFeedContext(req) });
    }
    const [state] = await tx.select(saveSelection(user.id)).from(posts).where(eq(posts.id, id));
    return state;
  });
}
router.put("/:id/save", async (req, res) => {
  res.json(await setSave(req, true));
});
router.delete("/:id/save", async (req, res) => {
  res.json(await setSave(req, false));
});
async function setPin(req: Request, pinned: boolean) {
  const user = await requireUser(req);
  await limitUser("reaction", user.id);
  const parsedId = z.uuid().safeParse(req.params.id);
  if (!parsedId.success) throw new AuthError(400, "invalid_post_id");
  const id = parsedId.data;
  return db.transaction(async (tx) => {
    const [post] = await tx
      .select({ id: posts.id, authorId: posts.authorId, parentId: posts.parentId })
      .from(posts)
      .where(eq(posts.id, id))
      .for("key share");
    if (!post) throw new AuthError(404, "post_not_found");
    if (post.authorId !== user.id) throw new AuthError(403, "not_post_author");
    const [previous] = await tx
      .select({ postId: profilePins.postId })
      .from(profilePins)
      .where(eq(profilePins.userId, user.id))
      .for("update");
    if (pinned) {
      if (post.parentId) throw new AuthError(400, "invalid_pin");
      await tx
        .insert(profilePins)
        .values({ userId: user.id, postId: id })
        .onConflictDoUpdate({ target: profilePins.userId, set: { postId: id, createdAt: sql`now()` } });
    } else {
      await tx.delete(profilePins).where(and(eq(profilePins.userId, user.id), eq(profilePins.postId, id)));
    }
    const changed = [id, ...(previous && previous.postId !== id ? [previous.postId] : [])];
    await publishLiveChange(tx, changed);
    return { pinned, previousPinnedId: pinned && previous?.postId !== id ? (previous?.postId ?? null) : null };
  });
}
router.put("/:id/pin", async (req, res) => {
  res.json(await setPin(req, true));
});
router.delete("/:id/pin", async (req, res) => {
  res.json(await setPin(req, false));
});
router.patch("/:id", async (req, res) => {
  const user = await requireUser(req);
  await limitUser("post_edit", user.id);
  const parsed = postContentSchema.safeParse(req.body);
  if (!parsed.success) throw new AuthError(400, "invalid_content");
  const id = req.params.id;
  await db.transaction((tx) => editPost(tx, { id, content: parsed.data.content, editor: { kind: "author", id: user.id } }));
  res.json({
    post: await findPost(id, user.id),
    serverNow: new Date().toISOString(),
  });
});
router.delete("/:id", async (req, res) => {
  const user = await requireUser(req);
  await limitUser("post_edit", user.id);
  const deleted = await db.transaction((tx) => removePost(tx, req.params.id, { condition: eq(posts.authorId, user.id) }));
  if (!deleted) {
    await findPost(req.params.id);
    throw new AuthError(403, "not_post_author");
  }
  if (deleted.voice) await flushMediaDeletions(deleted.voice.key);
  res.status(204).end();
});
export default router;
