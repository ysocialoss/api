ALTER TABLE "post_images" ADD COLUMN "width" integer;--> statement-breakpoint
ALTER TABLE "post_images" ADD COLUMN "height" integer;--> statement-breakpoint
ALTER TABLE "post_images" ADD COLUMN "blurhash" text;--> statement-breakpoint
ALTER TABLE "post_images" ADD CONSTRAINT "post_images_dimensions" CHECK (("width" IS NULL AND "height" IS NULL) OR ("width" > 0 AND "height" > 0));--> statement-breakpoint
ALTER TABLE "post_images" ADD CONSTRAINT "post_images_blurhash_length" CHECK ("blurhash" IS NULL OR char_length("blurhash") BETWEEN 6 AND 40);
