import { and, asc, eq, gt, isNull } from "drizzle-orm";
import { db } from "../db/index.ts";
import { postImages } from "../db/schema.ts";
import { describeStoredImage } from "./image-placeholder.ts";
import { runImageWork } from "./image-work.ts";
import { getAvatar } from "./r2.ts";

const missing = isNull(postImages.blurhash);
const busyDelayMs = 2000;
const idleDelayMs = 6 * 60 * 60 * 1000;

export type BackfillStep = { id: string; outcome: "updated" | "skipped" | "failed" } | null;

export async function describeNextImage(after?: string): Promise<BackfillStep> {
  return db.transaction(async (tx) => {
    const [row] = await tx
      .select({ id: postImages.id, data: postImages.data, objectKey: postImages.objectKey })
      .from(postImages)
      .where(and(missing, after ? gt(postImages.id, after) : undefined))
      .orderBy(asc(postImages.id))
      .limit(1)
      .for("update", { skipLocked: true });
    if (!row) return null;
    try {
      const bytes = row.objectKey ? Buffer.from(await getAvatar(row.objectKey)) : row.data;
      if (!bytes) return { id: row.id, outcome: "skipped" };
      const metadata = await runImageWork(() => describeStoredImage(bytes));
      await tx.update(postImages).set(metadata).where(eq(postImages.id, row.id));
      return { id: row.id, outcome: "updated" };
    } catch (error) {
      console.warn({ event: "post_image_metadata_failed", id: row.id, error: String(error) });
      return { id: row.id, outcome: "failed" };
    }
  });
}

export function startImageMetadataBackfill() {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;
  let after: string | undefined;
  let updated = 0;
  const next = (delay: number) => {
    if (stopped) return;
    timer = setTimeout(() => void step(), delay);
    timer.unref();
  };
  const step = async () => {
    try {
      const result = await describeNextImage(after);
      if (!result) {
        if (updated > 0) console.info({ event: "post_image_metadata_finished", updated });
        after = undefined;
        updated = 0;
        next(idleDelayMs);
        return;
      }
      after = result.id;
      if (result.outcome === "updated") updated += 1;
      next(busyDelayMs);
    } catch {
      console.error({ event: "post_image_metadata_unavailable" });
      next(idleDelayMs);
    }
  };
  next(0);
  return () => {
    stopped = true;
    clearTimeout(timer);
  };
}
