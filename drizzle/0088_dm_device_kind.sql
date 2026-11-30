ALTER TABLE "dm_devices" ADD COLUMN "kind" text;--> statement-breakpoint
ALTER TABLE "dm_devices" ADD CONSTRAINT "dm_devices_kind_check" CHECK ("dm_devices"."kind" is null or "dm_devices"."kind" in ('phone', 'tablet', 'desktop'));
