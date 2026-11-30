import { and, asc, count, eq, gt, isNull } from "drizzle-orm";
import { db, pool } from "../db/index.ts";
import { postImages } from "../db/schema.ts";
import { describeStoredImage } from "./image-placeholder.ts";
import { runImageWork } from "./image-work.ts";
import { getAvatar } from "./r2.ts";

const BACKFILL_LOCK = 7_001_071;
const batchSize = 20;
const pauseMs = 1500;
const missing = isNull(postImages.blurhash);

export async function countImagesWithoutMetadata() {
  const [{ value }] = await db.select({ value: count() }).from(postImages).where(missing);
  return value;
}

export async function backfillImageMetadata(signal?: AbortSignal, pause = 0) {
  let updated = 0;
  let failed = 0;
  let after: string | undefined;
  for (;;) {
    signal?.throwIfAborted();
    const batch = await db.select({ id: postImages.id, data: postImages.data, objectKey: postImages.objectKey })
      .from(postImages)
      .where(and(missing, after ? gt(postImages.id, after) : undefined))
      .orderBy(asc(postImages.id)).limit(batchSize);
    if (!batch.length) return { updated, failed };
    for (const { id, data, objectKey } of batch) {
      after = id;
      try {
        const bytes = objectKey ? Buffer.from(await getAvatar(objectKey)) : data;
        if (!bytes) continue;
        const metadata = await runImageWork(() => describeStoredImage(bytes));
        const rows = await db.update(postImages).set(metadata)
          .where(and(eq(postImages.id, id), missing)).returning({ id: postImages.id });
        if (rows.length) updated++;
      } catch (error) {
        failed++;
        console.warn({ event: "post_image_metadata_failed", id, error: String(error) });
      }
    }
    if (pause) await new Promise((resolve) => setTimeout(resolve, pause));
  }
}

export function startImageMetadataBackfill() {
  const controller = new AbortController();
  void (async () => {
    const lock = await pool.connect().catch(() => undefined);
    if (!lock) return;
    try {
      const { rows } = await lock.query<{ locked: boolean }>("SELECT pg_try_advisory_lock($1) AS locked", [BACKFILL_LOCK]);
      if (!rows[0]?.locked) return;
      const remaining = await countImagesWithoutMetadata();
      if (!remaining) return;
      console.info({ event: "post_image_metadata_backfill_started", remaining });
      const result = await backfillImageMetadata(controller.signal, pauseMs);
      console.info({ event: "post_image_metadata_backfill_finished", ...result });
    } catch {
      if (!controller.signal.aborted) console.error({ event: "post_image_metadata_backfill_unavailable" });
    } finally {
      lock.release(true);
    }
  })();
  return () => controller.abort();
}
