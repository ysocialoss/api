import { Router } from "express";
import { and, count, eq, isNotNull, isNull } from "drizzle-orm";
import { z } from "zod";
import { requireAdminWrite, requireStaff } from "./admin-access.ts";
import { inviteAllowanceSetting, storedSetting, writeSetting } from "./app-settings.ts";
import { AuthError } from "./auth/provider.ts";
import { db } from "./db/index.ts";
import { moderationActivity, users } from "./db/schema.ts";

const router = Router();

async function overview() {
  const [stored, [custom], [shared]] = await Promise.all([
    storedSetting(db, inviteAllowanceSetting),
    db.select({ n: count() }).from(users).where(and(isNotNull(users.approvedAt), isNotNull(users.inviteAllowance))),
    db.select({ n: count() }).from(users).where(and(isNotNull(users.approvedAt), isNull(users.inviteAllowance))),
  ]);
  const standard = inviteAllowanceSetting.standard();
  return {
    allowance: stored ?? standard,
    standard,
    changed: stored !== null,
    customUsers: custom.n,
    followingUsers: shared.n,
  };
}

router.get("/", async (req, res) => {
  const viewer = await requireStaff(req);
  res.json({ ...(await overview()), canEdit: viewer.role === "admin" });
});

router.put("/", async (req, res) => {
  const viewer = await requireAdminWrite(req);
  const input = z.strictObject({ allowance: inviteAllowanceSetting.schema.nullable() }).safeParse(req.body);
  if (!input.success) throw new AuthError(400, "invalid_invite_allowance");
  await db.transaction(async (tx) => {
    const [actor] = await tx.select({ id: users.id, handle: users.handle, role: users.role, bannedAt: users.bannedAt })
      .from(users).where(eq(users.id, viewer.id)).for("update");
    if (actor?.role !== "admin" || actor.bannedAt) throw new AuthError(403, "admin_required");
    const before = (await storedSetting(tx, inviteAllowanceSetting)) ?? inviteAllowanceSetting.standard();
    await writeSetting(tx, inviteAllowanceSetting, input.data.allowance, actor.id);
    const after = input.data.allowance ?? inviteAllowanceSetting.standard();
    if (before === after) return;
    await tx.insert(moderationActivity).values({
      actorId: actor.id, actorHandle: actor.handle, targetId: actor.id, targetHandle: actor.handle,
      action: "setDefaultInviteAllowance", detail: `from ${before} to ${after}`,
    });
  });
  res.json({ ...(await overview()), canEdit: true });
});

export default router;
