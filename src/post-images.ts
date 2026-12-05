import { limitUser } from "./rate-limits.ts";
import express, { type Response } from "express";
import { randomUUID } from "node:crypto";
import { and, count, eq, gt, isNull, lte } from "drizzle-orm";
import sharp from "sharp";
import { z } from "zod";
import { AuthError } from "./auth/provider.ts";
import { requireUser, readViewerId } from "./auth/request.ts";
import { db } from "./db/index.ts";
import { postImageFlags, postImages, posts, users } from "./db/schema.ts";
import { screenImage, withImageModeration } from "./image-moderation.ts";
import { imageWorkStats, runImageWork } from "./storage/image-work.ts";
import { isAnimatedPng } from "./storage/animated-png.ts";
import { scanUpload } from "./safety/hash-match.ts";
import { blurhashOf, type StoredImageMetadata } from "./storage/image-placeholder.ts";
import { claimStagedUpload, discardStagedUpload, stageMediaUpload } from "./storage/media-lifecycle.ts";
import { getAvatar, requireAvatarStorage } from "./storage/r2.ts";

type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];
// `data` only exists on rows from before the R2 move, until the backfill clears it.
type StoredImage = { data: Buffer | null; objectKey: string | null };
export type ProcessedImage = StoredImageMetadata & { data: Buffer<ArrayBuffer> };

export const maxPostImages = 4;
const maxUploadBytes = 8 * 1024 * 1024;
const draftLifetimeMs = 60 * 60 * 1000;
const flagLifetimeMs = 7 * 24 * 60 * 60 * 1000;
const outputType = "image/avif";
export const imageFlagCutoff = () => new Date(Date.now() - flagLifetimeMs);
const formats = new Set(["jpeg", "png", "webp"]);

// The AVIF encode at 2048px dominates memory (~120-170 MiB per photo whatever the input size).
// Effort 3 produces the same file size as 4 with about a quarter less memory and far less time.
async function normalizeImage(data: Buffer): Promise<ProcessedImage> {
  return runImageWork(async () => {
    try {
      const image = sharp(data, { limitInputPixels: 25_000_000, failOn: "warning" });
      const { format, pages } = await image.metadata();
      if (!format || !formats.has(format) || (pages ?? 1) !== 1 ||
          (format === "png" && isAnimatedPng(data)))
        throw new Error("Unsupported image format");
      const { data: normalized, info } = await image.autoOrient()
        .resize({ width: 2048, height: 2048, fit: "inside", withoutEnlargement: true })
        .avif({ quality: 60, effort: 3 })
        .toBuffer({ resolveWithObject: true });
      const blurhash = await blurhashOf(data, { limitInputPixels: 25_000_000 });
      return { data: normalized, width: info.width, height: info.height, blurhash };
    } catch {
      throw new AuthError(400, "invalid_post_image");
    }
  });
}

function uploadFilename(header: string | undefined) {
  if (!header) return null;
  try {
    const name = decodeURIComponent(header).split(/[\\/]/).at(-1) ?? "";
    return Array.from(name.replace(/[\p{Cc}\p{Cf}]/gu, "").trim()).slice(0, 255).join("") || null;
  } catch {
    return null;
  }
}

export const storedImage = { data: postImages.data, objectKey: postImages.objectKey };

export async function sendPostImage(res: Response, image: StoredImage) {
  const data = image.objectKey ? Buffer.from(await getAvatar(image.objectKey)) : image.data;
  if (!data) throw new AuthError(404, "post_image_not_found");
  res.set({ "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" });
  res.type(outputType).send(data);
}

// Uploads to R2, then hands `insert` the key to save in the same transaction that claims
// the staged object. Deleting the row later queues the object for removal through the
// post_images_object_cleanup trigger.
export async function savePostImage<T>(
  { data, width, height, blurhash }: ProcessedImage,
  insert: (tx: Transaction, image: { objectKey: string } & StoredImageMetadata) => Promise<T>,
): Promise<T> {
  const objectKey = `post-images/${randomUUID()}.avif`;
  await stageMediaUpload(objectKey, data, outputType);
  try {
    return await db.transaction(async (tx) => {
      await claimStagedUpload(tx, objectKey);
      return await insert(tx, { objectKey, width, height, blurhash });
    });
  } catch (error) {
    await discardStagedUpload(objectKey);
    throw error;
  }
}

const router = express.Router();
router.use((_req, res, next) => {
  res.set("Cache-Control", "no-store");
  next();
});
const draft = and(isNull(postImages.postId), isNull(postImages.draftId));
export const postImageUploadBody = express.raw({ type: "application/octet-stream", limit: maxUploadBytes, inflate: false });

export async function processPostImage<T>(
  { body, uploaderId, filename, ip }: { body: unknown; uploaderId: string; filename: string | undefined; ip?: string | null },
  save: (image: ProcessedImage) => Promise<T>,
): Promise<T> {
  if (!Buffer.isBuffer(body) || !body.length)
    throw new AuthError(400, "invalid_post_image");
  await scanUpload({ bytes: body, mime: "application/octet-stream", surface: "post_image", uploaderId, ip });
  requireAvatarStorage();
  return withImageModeration(async () => {
    const started = performance.now();
    const processed = await normalizeImage(body);
    const { data } = processed;
    console.info({
      event: "post_image_processed",
      bytesIn: body.length,
      bytesOut: data.length,
      ms: Math.round(performance.now() - started),
      rssMiB: Math.round(process.memoryUsage.rss() / 1048576),
      gate: imageWorkStats(),
    });
    await screenImage({ data, uploaderId, filename: uploadFilename(filename) });
    return save(processed);
  });
}

router.post("/", async (req, res, next) => {
  res.locals.uploaderId = (await requireUser(req)).id;
  await limitUser("upload", res.locals.uploaderId);
  next();
}, postImageUploadBody, async (req, res) => {
  const uploaderId: string = res.locals.uploaderId;
  const saved = await processPostImage(
    { body: req.body, uploaderId, filename: req.get("x-post-image-name"), ip: req.ip },
    (processed) => savePostImage(processed, async (tx, image) => {
      const [uploader] = await tx.select({ approvedAt: users.approvedAt, bannedAt: users.bannedAt })
        .from(users).where(eq(users.id, uploaderId)).for("update");
      if (!uploader?.approvedAt || uploader.bannedAt) throw new AuthError(403, "post_image_upload_forbidden");
      const now = new Date();
      const [pending] = await tx.select({ value: count() }).from(postImages)
        .where(and(eq(postImages.uploaderId, uploaderId), draft, gt(postImages.expiresAt, now)));
      if (pending.value >= 16) throw new AuthError(429, "post_image_draft_limit");
      const [row] = await tx.insert(postImages)
        .values({ uploaderId, ...image, expiresAt: new Date(now.getTime() + draftLifetimeMs) })
        .returning({ id: postImages.id });
      return { id: row.id, width: image.width, height: image.height, blurhash: image.blurhash };
    }),
  );
  res.status(201).json(saved);
});

router.get("/:id", async (req, res) => {
  const id = z.uuid().safeParse(req.params.id);
  if (!id.success) throw new AuthError(404, "post_image_not_found");
  const [published] = await db.select(storedImage).from(postImages)
    .innerJoin(users, eq(users.id, postImages.uploaderId))
    .innerJoin(posts, eq(posts.id, postImages.postId))
    .where(and(eq(postImages.id, id.data), isNull(users.bannedAt), isNull(posts.hiddenAt)));
  if (published) return sendPostImage(res, published);

  const viewerId = await readViewerId(req);
  const [owned] = viewerId ? await db.select(storedImage).from(postImages)
    .innerJoin(users, eq(users.id, postImages.uploaderId))
    .where(and(eq(postImages.id, id.data), eq(postImages.uploaderId, viewerId), isNull(postImages.postId),
      gt(postImages.expiresAt, new Date()), isNull(users.bannedAt))) : [];
  if (!owned) throw new AuthError(404, "post_image_not_found");
  await sendPostImage(res, owned);
});

router.delete("/:id", async (req, res) => {
  const user = await requireUser(req);
  const id = z.uuid().safeParse(req.params.id);
  if (!id.success) throw new AuthError(404, "post_image_not_found");
  await db.delete(postImages).where(and(eq(postImages.id, id.data), eq(postImages.uploaderId, user.id), draft));
  res.sendStatus(204);
});

export function startPostImageCleanup() {
  const sweep = () => {
    void db.delete(postImages).where(and(draft, lte(postImages.expiresAt, new Date())))
      .catch((cause: unknown) => console.error({ event: "post_image_cleanup_failed", cause }));
    void db.delete(postImageFlags).where(lte(postImageFlags.createdAt, imageFlagCutoff()))
      .catch((cause: unknown) => console.error({ event: "post_image_flag_cleanup_failed", cause }));
  };
  sweep();
  const timer = setInterval(sweep, 15 * 60 * 1000);
  return () => clearInterval(timer);
}

export default router;
