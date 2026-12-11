import { Router } from "express";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "./db/index.ts";
import { users } from "./db/schema.ts";
import { AuthError } from "./auth/provider.ts";
import { requireApprovedUser, requireUser } from "./auth/request.ts";
import { publishDmChange } from "./dm-events.ts";

const router = Router();
router.use((_req, res, next) => {
  res.set("Cache-Control", "no-store");
  next();
});

router.get("/", async (req, res) => {
  const user = await requireApprovedUser(req);
  const [row] = await db.select({ status: users.presenceStatus }).from(users).where(eq(users.id, user.id));
  res.json({ status: row?.status ?? "online" });
});

router.put("/", async (req, res) => {
  const user = await requireUser(req);
  const input = z.strictObject({ status: z.enum(["online", "idle", "dnd", "offline"]) }).safeParse(req.body);
  if (!input.success) throw new AuthError(400, "invalid_status");
  await db.transaction(async (tx) => {
    await tx.update(users).set({ presenceStatus: input.data.status }).where(eq(users.id, user.id));
    await publishDmChange(tx, user.id, { type: "status", status: input.data.status });
  });
  res.json({ status: input.data.status });
});

export default router;
