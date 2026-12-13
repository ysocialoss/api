import { limitUser } from "./rate-limits.ts";
import {
  replaceProfileMedia,
  removeRecentAvatar,
  recentAvatarLimit,
} from "./storage/media-lifecycle.ts";
import { Router } from "express";
import { and, desc, eq, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { readViewerId, requireProfileOwner } from "./auth/request.ts";
import { AuthError } from "./auth/provider.ts";
import { db } from "./db/index.ts";
import { authIdentities, avatarHistory, users } from "./db/schema.ts";
import { stageAvatarUpload } from "./storage/profile-upload.ts";
import { getAvatar } from "./storage/r2.ts";

const router = Router();
router.use((_req, res, next) => {
  res.set({ "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" });
  next();
});
router.put("/me", async (req, res) => {
  // Authenticate and check the origin before buffering any upload.
  const viewer = await requireProfileOwner(req);
  await limitUser("upload", viewer.id);
  const media = await stageAvatarUpload(req, res, viewer.id);
  await replaceProfileMedia(viewer.id, media);
  res.json({ avatarUrl: `/api/${media.key}` });
});
function avatarFile(value: unknown) {
  const file = z
    .string()
    .regex(/^[a-f0-9-]{36}\.(avif|png)$/)
    .safeParse(value);
  if (
    !file.success ||
    !z.string().uuid().safeParse(file.data.split(".")[0]).success
  )
    throw new AuthError(404, "avatar_not_found");
  return file.data;
}
router.get("/recent", async (req, res) => {
  const viewerId = await readViewerId(req);
  if (!viewerId) throw new AuthError(401, "sign_in_required");
  const rows = await db
    .select({ key: avatarHistory.key })
    .from(avatarHistory)
    .innerJoin(users, eq(users.id, avatarHistory.userId))
    .where(
      and(
        eq(avatarHistory.userId, viewerId),
        sql`${avatarHistory.key} is distinct from ${users.avatarKey}`,
      ),
    )
    .orderBy(desc(avatarHistory.usedAt))
    .limit(recentAvatarLimit);
  res.json({
    avatars: rows.map(({ key }) => ({
      id: key.slice("avatars/".length),
      avatarUrl: `/api/${key}`,
    })),
  });
});
router.post("/recent/:file", async (req, res) => {
  const viewer = await requireProfileOwner(req);
  const key = `avatars/${avatarFile(req.params.file)}`;
  await replaceProfileMedia(viewer.id, { kind: "avatar", key, fromRecent: true });
  res.json({ avatarUrl: `/api/${key}` });
});
router.delete("/recent/:file", async (req, res) => {
  const viewer = await requireProfileOwner(req);
  await removeRecentAvatar(viewer.id, `avatars/${avatarFile(req.params.file)}`);
  res.sendStatus(204);
});
const identityTypes = new Set(["image/png", "image/jpeg", "image/webp", "image/gif", "image/avif"]);
const identityMaxBytes = 2 * 1024 * 1024;
router.get("/identity/:userId", async (req, res) => {
  const userId = z.string().uuid().safeParse(req.params.userId);
  if (!userId.success) throw new AuthError(404, "avatar_not_found");
  const [row] = await db
    .select({ picture: authIdentities.picture })
    .from(users)
    .innerJoin(authIdentities, and(eq(authIdentities.userId, users.id), isNull(authIdentities.deletedAt)))
    .where(and(eq(users.id, userId.data), isNull(users.avatarKey), eq(users.identityAvatarHidden, false)))
    .limit(1);
  const picture = z.string().url().startsWith("https://").safeParse(row?.picture);
  if (!picture.success) throw new AuthError(404, "avatar_not_found");
  let upstream: Response;
  try {
    upstream = await fetch(picture.data, {
      redirect: "error",
      headers: { Accept: "image/*", "User-Agent": "YSocial Avatar Proxy" },
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    throw new AuthError(502, "avatar_unavailable");
  }
  const type = upstream.headers.get("content-type")?.split(";")[0].trim().toLowerCase() ?? "";
  const length = Number(upstream.headers.get("content-length") ?? 0);
  if (!upstream.ok || !upstream.body || !identityTypes.has(type) || length > identityMaxBytes) {
    await upstream.body?.cancel();
    throw new AuthError(upstream.status === 404 ? 404 : 502, "avatar_unavailable");
  }
  const body = Buffer.from(await upstream.arrayBuffer());
  if (body.length > identityMaxBytes) throw new AuthError(502, "avatar_unavailable");
  res.set({ "Cache-Control": "public, max-age=600", "Cross-Origin-Resource-Policy": "same-origin" }).type(type).send(body);
});
router.get("/:file", async (req, res) => {
  // Keep previously uploaded PNG avatars readable.
  const key = `avatars/${avatarFile(req.params.file)}`;
  const [user] = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.avatarKey, key))
    .limit(1);
  if (!user) {
    const viewerId = await readViewerId(req);
    const [recent] = viewerId
      ? await db
          .select({ key: avatarHistory.key })
          .from(avatarHistory)
          .where(
            and(eq(avatarHistory.key, key), eq(avatarHistory.userId, viewerId)),
          )
          .limit(1)
      : [];
    if (!recent) throw new AuthError(404, "avatar_not_found");
    res.set("Cache-Control", "private, max-age=3600");
  }
  const body = await getAvatar(key);
  res
    .type(key.endsWith(".avif") ? "image/avif" : "image/png")
    .send(Buffer.from(body));
});
export default router;
