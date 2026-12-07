import { randomUUID } from "node:crypto";
import type { Response } from "express";
import { AuthError } from "./auth/provider.ts";
import { db } from "./db/index.ts";
import type { Transaction } from "./event-data.ts";
import type { ProcessedImage } from "./post-images.ts";
import { claimStagedUpload, discardStagedUpload, stageMediaUpload } from "./storage/media-lifecycle.ts";
import type { StoredImageMetadata } from "./storage/image-placeholder.ts";
import { getAvatar } from "./storage/r2.ts";

export type EventImagePrefix = "event-assets/" | "event-images/";
const outputType = "image/avif";

export async function saveEventImage<T>(
  { data, width, height, blurhash }: ProcessedImage,
  prefix: EventImagePrefix,
  insert: (tx: Transaction, image: { objectKey: string } & StoredImageMetadata) => Promise<T>,
): Promise<T> {
  const objectKey = `${prefix}${randomUUID()}.avif`;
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

export async function sendEventImage(res: Response, objectKey: string, cacheControl: string) {
  let data: Buffer;
  try {
    data = Buffer.from(await getAvatar(objectKey));
  } catch {
    throw new AuthError(404, "event_image_not_found");
  }
  res.set({ "Cache-Control": cacheControl, "X-Content-Type-Options": "nosniff" });
  res.type(outputType).send(data);
}
