import { count, isNull } from "drizzle-orm";
import { db, pool } from "../src/db/index.ts";
import { postImages } from "../src/db/schema.ts";
import { describeNextImage } from "../src/storage/image-metadata-backfill.ts";

try {
  const [{ value: remaining }] = await db.select({ value: count() }).from(postImages).where(isNull(postImages.blurhash));
  console.info({ event: "post_images_without_metadata", count: remaining });
  if (!process.argv.includes("--dry-run")) {
    let updated = 0;
    let failed = 0;
    let after: string | undefined;
    for (;;) {
      const step = await describeNextImage(after);
      if (!step) break;
      after = step.id;
      if (step.outcome === "updated") updated++;
      if (step.outcome === "failed") failed++;
      if ((updated + failed) % 50 === 0) console.info({ event: "post_image_metadata_progress", updated, failed });
    }
    console.info({ event: "post_image_metadata_finished", updated, failed });
  }
} finally {
  await pool.end();
}
