import { pool } from "../src/db/index.ts";
import { backfillImageMetadata, countImagesWithoutMetadata } from "../src/storage/image-metadata-backfill.ts";
import { requireAvatarStorage } from "../src/storage/r2.ts";

try {
  requireAvatarStorage();
  console.info({ event: "post_images_without_metadata", count: await countImagesWithoutMetadata() });
  if (!process.argv.includes("--dry-run")) {
    console.info({ event: "post_image_metadata_finished", ...(await backfillImageMetadata()) });
  }
} finally {
  await pool.end();
}
