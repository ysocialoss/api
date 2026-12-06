import { Router } from "express";
import { sql } from "drizzle-orm";
import { requireStaff } from "./admin-access.ts";
import { db } from "./db/index.ts";
import { imageFlagCutoff } from "./post-images.ts";
import { shapeQueueCounts, type QueueRow } from "./queue-counts.ts";

export async function readQueueCounts(isAdmin: boolean) {
  const { rows: [row] } = await db.execute(sql`
    select
      (select count(*) from reports where status = 'open') as reports,
      (select count(*) from moderation_appeals where status = 'open') as appeals,
      (select count(*) from users where approved_at is null and banned_at is null) as waitlist,
      (select count(*) from post_image_flags where created_at > ${imageFlagCutoff().toISOString()}) as flags,
      (select count(*) from contact_messages where handled_at is null) as contact,
      (select count(*) from csam_incidents where bka_ref is null) as safety`);
  return shapeQueueCounts(row as QueueRow, isAdmin);
}

const router = Router();
router.use((_req, res, next) => {
  res.set("Cache-Control", "no-store");
  next();
});

router.get("/", async (req, res) => {
  const viewer = await requireStaff(req);
  res.json({ role: viewer.role, ...await readQueueCounts(viewer.role === "admin") });
});

export default router;
