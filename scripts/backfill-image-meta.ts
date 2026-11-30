import { and, asc, count, eq, gt, isNull } from "drizzle-orm";
import { db, pool } from "../src/db/index.ts";
import { postImages } from "../src/db/schema.ts";
import { describeStoredImage } from "../src/storage/image-placeholder.ts";
import { runImageWork } from "../src/storage/image-work.ts";
import { getAvatar, requireAvatarStorage } from "../src/storage/r2.ts";

const batchSize = 50;
const missing = isNull(postImages.blurhash);

try {
  requireAvatarStorage();
  const [{ value: remaining }] = await db.select({ value: count() }).from(postImages).where(missing);
  console.info({ event: "post_images_without_metadata", count: remaining });
  if (!process.argv.includes("--dry-run")) {
    let updated = 0;
    let failed = 0;
    let after: string | undefined;
    for (;;) {
      const batch = await db.select({ id: postImages.id, data: postImages.data, objectKey: postImages.objectKey })
        .from(postImages)
        .where(and(missing, after ? gt(postImages.id, after) : undefined))
        .orderBy(asc(postImages.id)).limit(batchSize);
      if (!batch.length) break;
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
      console.info({ event: "post_image_metadata_progress", updated, failed });
    }
    console.info({ event: "post_image_metadata_finished", updated, failed });
  }
} finally {
  await pool.end();
}
