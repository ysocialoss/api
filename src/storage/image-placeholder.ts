import { encode } from "blurhash";
import sharp, { type SharpOptions } from "sharp";

export type StoredImageMetadata = {
  width: number;
  height: number;
  blurhash: string;
};

export async function blurhashOf(input: Buffer, options?: SharpOptions) {
  const { data, info } = await sharp(input, options)
    .autoOrient()
    .resize({ width: 32, height: 32, fit: "inside" })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const wide = info.width >= info.height;
  return encode(
    new Uint8ClampedArray(data),
    info.width,
    info.height,
    wide ? 4 : 3,
    wide ? 3 : 4,
  );
}

export async function describeStoredImage(
  data: Buffer,
): Promise<StoredImageMetadata> {
  const { width, height } = await sharp(data, {
    limitInputPixels: 25_000_000,
  }).metadata();
  if (!width || !height) throw new Error("Image has no dimensions");
  return { width, height, blurhash: await blurhashOf(data) };
}
