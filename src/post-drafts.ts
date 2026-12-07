import { Router } from "express";
import { and, count, desc, eq, gt, inArray, isNull, notInArray, or } from "drizzle-orm";
import { z } from "zod";
import { AuthError } from "./auth/provider.ts";
import { requireApprovedUser } from "./auth/request.ts";
import { db } from "./db/index.ts";
import { type DraftGif, postDrafts, postImages, songs } from "./db/schema.ts";
import { maxPostImages } from "./post-images.ts";
import { klipyMediaUrl, signGifSelection } from "./storage/klipy.ts";
import { songExists, songPayload, type SongPayload } from "./songs.ts";

export const draftLifetimeMs = 365 * 24 * 60 * 60 * 1000;
export const maxDraftsPerUser = 50;

const text = (max: number) =>
  z.string().max(max).refine((value) => !value.includes("\u0000"));

const draftSchema = z
  .strictObject({
    content: z.string().refine((value) => !value.includes("\u0000") && Array.from(value).length <= 2000).default(""),
    gif: z
      .strictObject({
        url: klipyMediaUrl,
        previewUrl: klipyMediaUrl,
        title: text(300),
        width: z.number().positive().optional(),
        height: z.number().positive().optional(),
      })
      .nullable()
      .default(null),
    songId: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER).nullable().default(null),
    poll: z
      .strictObject({
        title: text(120),
        options: z.array(text(80)).max(6),
        anonymous: z.boolean(),
      })
      .nullable()
      .default(null),
    imageIds: z
      .array(z.uuid().transform((id) => id.toLowerCase()))
      .max(maxPostImages)
      .refine((ids) => new Set(ids).size === ids.length)
      .default([]),
  })
  .refine(
    ({ content, gif, poll, songId, imageIds }) =>
      content.trim() !== "" || gif !== null || poll !== null || songId !== null || imageIds.length > 0,
    "A draft needs some content.",
  );

type DraftRow = typeof postDrafts.$inferSelect;

function serialize(row: DraftRow, userId: string, attached: Set<string>, song: SongPayload | null) {
  const gif: DraftGif | null = row.gif;
  return {
    id: row.id,
    content: row.content,
    gif: gif ? { ...gif, token: signGifSelection(gif, userId) } : null,
    poll: row.poll,
    song,
    imageIds: row.imageIds.filter((id) => attached.has(id)),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    expiresAt: new Date(row.updatedAt.getTime() + draftLifetimeMs).toISOString(),
  };
}

async function draftSongs(drafts: DraftRow[]) {
  const ids = [...new Set(drafts.flatMap(({ songId }) => (songId === null ? [] : [songId])))];
  if (!ids.length) return new Map<number, SongPayload>();
  const rows = await db.select().from(songs).where(inArray(songs.id, ids));
  return new Map(rows.map((row) => [row.id, songPayload(row)]));
}

async function attachedImages(drafts: DraftRow[]) {
  if (!drafts.length) return new Set<string>();
  const rows = await db
    .select({ id: postImages.id })
    .from(postImages)
    .where(inArray(postImages.draftId, drafts.map(({ id }) => id)));
  return new Set(rows.map(({ id }) => id));
}

const router = Router();
router.use((_req, res, next) => {
  res.set("Cache-Control", "no-store");
  next();
});

router.get("/", async (req, res) => {
  const user = await requireApprovedUser(req);
  const rows = await db
    .select()
    .from(postDrafts)
    .where(and(eq(postDrafts.userId, user.id), gt(postDrafts.updatedAt, new Date(Date.now() - draftLifetimeMs))))
    .orderBy(desc(postDrafts.updatedAt), desc(postDrafts.id));
  const attached = await attachedImages(rows);
  const chosen = await draftSongs(rows);
  res.json({ drafts: rows.map((row) => serialize(row, user.id, attached, row.songId === null ? null : (chosen.get(row.songId) ?? null))) });
});

async function save(userId: string, input: z.output<typeof draftSchema>, draftId?: string) {
  if (input.songId !== null && !(await songExists(input.songId))) throw new AuthError(400, "invalid_draft_song");
  return db.transaction(async (tx) => {
    const now = new Date();
    let id = draftId;
    if (id) {
      const [existing] = await tx
        .select({ id: postDrafts.id })
        .from(postDrafts)
        .where(and(eq(postDrafts.id, id), eq(postDrafts.userId, userId)))
        .for("update");
      if (!existing) throw new AuthError(404, "draft_not_found");
    } else {
      const [{ value }] = await tx.select({ value: count() }).from(postDrafts).where(eq(postDrafts.userId, userId));
      if (value >= maxDraftsPerUser) throw new AuthError(429, "post_draft_limit");
    }
    const values = {
      content: input.content,
      gif: input.gif,
      poll: input.poll,
      songId: input.songId,
      imageIds: input.imageIds,
      updatedAt: now,
    };
    const [row] = id
      ? await tx.update(postDrafts).set(values).where(eq(postDrafts.id, id)).returning()
      : await tx.insert(postDrafts).values({ ...values, userId, createdAt: now }).returning();
    id = row.id;
    if (input.imageIds.length) {
      const owned = await tx
        .select({ id: postImages.id })
        .from(postImages)
        .where(
          and(
            inArray(postImages.id, input.imageIds),
            eq(postImages.uploaderId, userId),
            isNull(postImages.postId),
            or(eq(postImages.draftId, id), and(isNull(postImages.draftId), gt(postImages.expiresAt, now))),
          ),
        )
        .orderBy(postImages.id)
        .for("update");
      if (owned.length !== input.imageIds.length) throw new AuthError(400, "invalid_draft_attachment");
    }
    await tx
      .delete(postImages)
      .where(
        and(
          eq(postImages.draftId, id),
          input.imageIds.length ? notInArray(postImages.id, input.imageIds) : undefined,
        ),
      );
    if (input.imageIds.length)
      await tx
        .update(postImages)
        .set({ draftId: id, expiresAt: new Date(now.getTime() + draftLifetimeMs) })
        .where(inArray(postImages.id, input.imageIds));
    return row;
  });
}

async function respond(row: DraftRow, userId: string) {
  const chosen = await draftSongs([row]);
  return serialize(row, userId, new Set(row.imageIds), row.songId === null ? null : (chosen.get(row.songId) ?? null));
}

router.post("/", async (req, res) => {
  const user = await requireApprovedUser(req);
  const input = draftSchema.safeParse(req.body);
  if (!input.success) throw new AuthError(400, "invalid_draft");
  res.status(201).json(await respond(await save(user.id, input.data), user.id));
});

router.put("/:id", async (req, res) => {
  const user = await requireApprovedUser(req);
  const id = z.uuid().safeParse(req.params.id);
  if (!id.success) throw new AuthError(404, "draft_not_found");
  const input = draftSchema.safeParse(req.body);
  if (!input.success) throw new AuthError(400, "invalid_draft");
  res.json(await respond(await save(user.id, input.data, id.data.toLowerCase()), user.id));
});

router.delete("/:id", async (req, res) => {
  const user = await requireApprovedUser(req);
  const id = z.uuid().safeParse(req.params.id);
  if (!id.success) throw new AuthError(404, "draft_not_found");
  await db.delete(postDrafts).where(and(eq(postDrafts.id, id.data.toLowerCase()), eq(postDrafts.userId, user.id)));
  res.status(204).end();
});

export default router;
