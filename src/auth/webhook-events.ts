import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "../db/index.ts";
import { authIdentities, cnsWebhookEvents, users } from "../db/schema.ts";
import { env } from "../config.ts";
import { publishAccountChange } from "../live-events.ts";
import { endIdentitySessions, publishUserPostVisibility, removeIdentity, removeUser } from "../user-removal.ts";
import { AuthError, metadata } from "./provider.ts";

type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

const cnsUserId = z
  .union([z.number().int().nonnegative().safe(), z.string().regex(/^\d+$/)])
  .transform(String);
const timestamp = z.iso.datetime({ offset: true });

export const envelopeSchema = z.object({
  id: z.string().min(1).max(200),
  type: z.string().min(1).max(100),
  created_at: timestamp,
  data: z.unknown(),
});
export type CnsEnvelope = z.infer<typeof envelopeSchema>;

const userUpdatedSchema = z.object({
  user: z.object({
    id: cnsUserId,
    username: z.string().max(200).optional(),
    display_name: z.string().max(500).nullable().optional(),
    avatar: z.url({ protocol: /^https$/ }).max(2048).nullable().optional().catch(null),
  }),
  account_status: z.object({
    status: z.string().min(1).max(40),
    restrictions: z.array(z.string().max(80)).max(50).default([]),
    automated: z.boolean().default(false),
    reason_code: z.string().max(80).optional(),
    since: timestamp.optional(),
    expires_at: timestamp.optional(),
  }),
});
const userDeletedSchema = z.object({ user_id: cnsUserId });
const appDisconnectedSchema = z.object({ user_id: cnsUserId, client_id: z.string().min(1).max(200) });

export const cnsEventTypes = ["user.updated", "user.deleted", "app.disconnected", "ping"] as const;
export type CnsOutcome = "applied" | "duplicate" | "ignored";

function parse<T extends z.ZodType>(schema: T, data: unknown): z.infer<T> {
  const result = schema.safeParse(data);
  if (!result.success) throw new AuthError(400, "invalid_webhook");
  return result.data;
}

function lockIdentity(tx: Transaction, issuer: string, subject: string) {
  return tx
    .select()
    .from(authIdentities)
    .where(and(eq(authIdentities.issuer, issuer), eq(authIdentities.subject, subject)))
    .for("update")
    .then(([identity]) => (identity && !identity.deletedAt ? identity : undefined));
}

async function userUpdated(tx: Transaction, issuer: string, at: Date, input: z.infer<typeof userUpdatedSchema>) {
  const identity = await lockIdentity(tx, issuer, input.user.id);
  if (!identity) return;
  const set: Partial<typeof authIdentities.$inferInsert> = {};
  const profile = input.user;
  const profileIncluded = profile.username !== undefined;
  const pictureChanged = profileIncluded && (profile.avatar ?? null) !== identity.picture;
  if (profileIncluded && identity.profileSyncedAt < at) {
    set.username = profile.username;
    set.displayName = profile.display_name ?? "";
    set.picture = profile.avatar ?? null;
    set.profileSyncedAt = at;
  }
  const status = input.account_status;
  if (!identity.cnsStatusUpdatedAt || identity.cnsStatusUpdatedAt < at) {
    set.cnsStatus = status.status;
    set.cnsRestrictions = status.restrictions;
    set.cnsStatusReason = status.reason_code ?? null;
    set.cnsStatusAutomated = status.automated;
    set.cnsStatusSince = status.since ? new Date(status.since) : null;
    set.cnsStatusExpiresAt = status.expires_at ? new Date(status.expires_at) : null;
    set.cnsStatusUpdatedAt = at;
  }
  if (!Object.keys(set).length) return;
  await tx.update(authIdentities).set(set).where(eq(authIdentities.id, identity.id));
  if (!identity.userId) return;
  await publishAccountChange(tx, identity.userId);
  if (!pictureChanged || set.picture === undefined) return;
  const [owner] = await tx
    .select({ avatarKey: users.avatarKey, hidden: users.identityAvatarHidden })
    .from(users)
    .where(eq(users.id, identity.userId));
  if (owner && !owner.avatarKey && !owner.hidden) await publishUserPostVisibility(tx, identity.userId);
}

async function userDeleted(tx: Transaction, issuer: string, input: z.infer<typeof userDeletedSchema>) {
  const identity = await lockIdentity(tx, issuer, input.user_id);
  if (!identity) return;
  const [target] = identity.userId
    ? await tx
        .select({ id: users.id, avatarKey: users.avatarKey, bannerKey: users.bannerKey })
        .from(users)
        .where(eq(users.id, identity.userId))
        .for("update")
    : [];
  if (!target) {
    await removeIdentity(tx, identity.id);
    return;
  }
  await removeUser(tx, target);
  await publishAccountChange(tx, target.id);
}

async function appDisconnected(tx: Transaction, issuer: string, at: Date, input: z.infer<typeof appDisconnectedSchema>) {
  if (input.client_id !== env.CNS_CLIENT_ID) return false;
  const identity = await lockIdentity(tx, issuer, input.user_id);
  if (!identity || identity.lastSignInAt > at) return false;
  await endIdentitySessions(tx, identity.id);
  if (identity.userId) await publishAccountChange(tx, identity.userId);
  return true;
}

export async function processCnsEvent(event: CnsEnvelope): Promise<CnsOutcome> {
  if (event.type === "ping") return "applied";
  if (!(cnsEventTypes as readonly string[]).includes(event.type)) return "ignored";
  const at = new Date(event.created_at);
  const { issuer } = await metadata();
  return db.transaction(async (tx) => {
    const [fresh] = await tx
      .insert(cnsWebhookEvents)
      .values({ eventId: event.id, type: event.type })
      .onConflictDoNothing()
      .returning({ eventId: cnsWebhookEvents.eventId });
    if (!fresh) return "duplicate";
    switch (event.type) {
      case "user.updated":
        await userUpdated(tx, issuer, at, parse(userUpdatedSchema, event.data));
        return "applied";
      case "user.deleted":
        await userDeleted(tx, issuer, parse(userDeletedSchema, event.data));
        return "applied";
      default:
        return (await appDisconnected(tx, issuer, at, parse(appDisconnectedSchema, event.data))) ? "applied" : "ignored";
    }
  });
}
