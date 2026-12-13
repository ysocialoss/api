import { limitIp, limitUser } from "./rate-limits.ts";
import { Router } from "express";
import { randomBytes } from "node:crypto";
import { and, count, desc, eq, gt, isNull } from "drizzle-orm";
import { z } from "zod";
import { AuthError } from "./auth/provider.ts";
import { requireOrigin, requireSessionUser, requireUser } from "./auth/request.ts";
import { inviteAllowanceSetting, readSetting } from "./app-settings.ts";
import { db } from "./db/index.ts";
import { invites, users } from "./db/schema.ts";
import { publishWaitlistChange } from "./live-events.ts";

type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

const lifetimeMs = 30 * 24 * 60 * 60 * 1000;
export const inviteCodePattern = /^[A-Za-z0-9_-]{16,64}$/;

export const effectiveInviteAllowance = (override: number | null, standard: number) => override ?? standard;

export const standardInviteAllowance = (database: Pick<typeof db, "select">) => readSetting(database, inviteAllowanceSetting);

export async function inviteUsage(database: Pick<typeof db, "select">, userId: string) {
  const [{ used }] = await database.select({ used: count() }).from(invites)
    .where(eq(invites.inviterId, userId));
  return used;
}

export async function redeemInvite(tx: Transaction, code: string, userId: string) {
  const now = new Date();
  const [invite] = await tx.select({ id: invites.id, inviterId: invites.inviterId }).from(invites)
    .where(and(eq(invites.code, code), isNull(invites.redeemedBy), isNull(invites.redeemedAt), isNull(invites.revokedAt), gt(invites.expiresAt, now)))
    .for("update");
  if (!invite || invite.inviterId === userId) return false;
  await tx.update(invites).set({ redeemedBy: userId, redeemedAt: now }).where(eq(invites.id, invite.id));
  return true;
}

function inviteStatus(invite: { redeemedAt: Date | null; revokedAt: Date | null; expiresAt: Date }, now: Date) {
  if (invite.redeemedAt) return "redeemed";
  if (invite.revokedAt) return "revoked";
  return invite.expiresAt > now ? "open" : "expired";
}

const router = Router();

router.get("/", async (req, res) => {
  const viewer = await requireSessionUser(req);
  if (viewer.bannedAt) throw new AuthError(403, "account_banned");
  if (!viewer.approvedAt) throw new AuthError(403, "approval_required");
  const now = new Date();
  const [[row], rows, standard] = await Promise.all([
    db.select({ allowance: users.inviteAllowance }).from(users).where(eq(users.id, viewer.id)),
    db.select({
      id: invites.id,
      code: invites.code,
      createdAt: invites.createdAt,
      expiresAt: invites.expiresAt,
      redeemedAt: invites.redeemedAt,
      revokedAt: invites.revokedAt,
      redeemedHandle: users.handle,
      redeemedName: users.displayName,
    }).from(invites).leftJoin(users, eq(users.id, invites.redeemedBy))
      .where(eq(invites.inviterId, viewer.id))
      .orderBy(desc(invites.createdAt), desc(invites.id)),
    standardInviteAllowance(db),
  ]);
  const allowance = effectiveInviteAllowance(row?.allowance ?? null, standard);
  res.json({
    allowance,
    used: rows.length,
    remaining: Math.max(0, allowance - rows.length),
    invites: rows.map((invite) => ({
      id: invite.id,
      code: invite.code,
      createdAt: invite.createdAt.toISOString(),
      expiresAt: invite.expiresAt.toISOString(),
      redeemedAt: invite.redeemedAt?.toISOString() ?? null,
      status: inviteStatus(invite, now),
      redeemedBy: invite.redeemedHandle === null
        ? null
        : { handle: invite.redeemedHandle, displayName: invite.redeemedName ?? "" },
    })),
  });
});

router.post("/", async (req, res) => {
  const viewer = await requireUser(req);
  await limitUser("invite", viewer.id);
  const created = await db.transaction(async (tx) => {
    const [locked] = await tx.select({ allowance: users.inviteAllowance, bannedAt: users.bannedAt, approvedAt: users.approvedAt })
      .from(users).where(eq(users.id, viewer.id)).for("update");
    if (!locked || locked.bannedAt || !locked.approvedAt) throw new AuthError(403, "approval_required");
    const used = await inviteUsage(tx, viewer.id);
    if (used >= effectiveInviteAllowance(locked.allowance, await standardInviteAllowance(tx))) throw new AuthError(409, "invite_limit_reached");
    const [invite] = await tx.insert(invites).values({
      code: randomBytes(16).toString("base64url"),
      inviterId: viewer.id,
      expiresAt: new Date(Date.now() + lifetimeMs),
    }).returning();
    return invite;
  });
  res.status(201).json({
    id: created.id,
    code: created.code,
    createdAt: created.createdAt.toISOString(),
    expiresAt: created.expiresAt.toISOString(),
    redeemedAt: null,
    status: "open",
    redeemedBy: null,
  });
});

router.delete("/:id", async (req, res) => {
  const viewer = await requireUser(req);
  const id = z.uuid().safeParse(req.params.id);
  if (!id.success) throw new AuthError(404, "invite_not_found");
  const removed = await db.update(invites).set({ revokedAt: new Date() })
    .where(and(
      eq(invites.id, id.data), eq(invites.inviterId, viewer.id),
      isNull(invites.redeemedAt), isNull(invites.revokedAt), gt(invites.expiresAt, new Date()),
    ))
    .returning({ id: invites.id });
  if (!removed.length) throw new AuthError(404, "invite_not_found");
  res.sendStatus(204);
});

router.post("/redeem", async (req, res) => {
  requireOrigin(req);
  await limitIp("invite_redeem_ip", req);
  const viewer = await requireSessionUser(req);
  if (viewer.bannedAt) throw new AuthError(403, "account_banned");
  const input = z.strictObject({ code: z.string().regex(inviteCodePattern) }).safeParse(req.body);
  if (!input.success) throw new AuthError(400, "invite_invalid");
  await db.transaction(async (tx) => {
    const [locked] = await tx.select({ approvedAt: users.approvedAt }).from(users)
      .where(eq(users.id, viewer.id)).for("update");
    if (!locked) throw new AuthError(404, "user_not_found");
    if (locked.approvedAt) throw new AuthError(409, "already_approved");
    if (!(await redeemInvite(tx, input.data.code, viewer.id))) throw new AuthError(400, "invite_invalid");
    await tx.update(users).set({ approvedAt: new Date() }).where(eq(users.id, viewer.id));
    await publishWaitlistChange(tx, viewer.id);
  });
  res.sendStatus(204);
});

router.get("/:code", async (req, res) => {
  res.set("Cache-Control", "no-store");
  const code = z.string().regex(inviteCodePattern).safeParse(req.params.code);
  if (!code.success) {
    res.json({ valid: false, inviter: null });
    return;
  }
  const [invite] = await db.select({ handle: users.handle, displayName: users.displayName }).from(invites)
    .innerJoin(users, eq(users.id, invites.inviterId))
    .where(and(
      eq(invites.code, code.data), isNull(invites.redeemedAt), isNull(invites.revokedAt), gt(invites.expiresAt, new Date()), isNull(users.bannedAt),
    ));
  res.json(invite ? { valid: true, inviter: invite } : { valid: false, inviter: null });
});

export default router;
