import { limitUser } from "./rate-limits.ts";
import { randomInt, randomUUID } from "node:crypto";
import { and, asc, desc, eq, exists, gt, inArray, isNotNull, isNull, lt, lte, or, sql } from "drizzle-orm";
import express, { Router, type Request } from "express";
import { alias } from "drizzle-orm/pg-core";
import { z } from "zod";
import { AuthError } from "./auth/provider.ts";
import { requireApprovedUser, requireUser } from "./auth/request.ts";
import { db } from "./db/index.ts";
import { type DmSystemEvent, dmAttachments, dmCallParticipants, dmCalls, dmConversations, dmDevices, dmMembers, dmMessages, dmPollVotes, dmReactions, dmReceipts, mediaDeletions, notifications, users } from "./db/schema.ts";
import { activeMemberIds, activeMembers, insertSystemMessage, latestSequence, memberOf } from "./dm-members.ts";
import { discardStagedUpload, stageMediaUpload } from "./storage/media-lifecycle.ts";
import { getAvatar, requireAvatarStorage } from "./storage/r2.ts";
import {
  backfillLimit, deviceAction, deviceApproval, deviceLimit, deviceUpdate, envelopeBatch, envelopeBinding, deviceRevocation, directoryLimit, identifier,
  messageInput, messageProof, newDevice, parseInput, pendingLifetime, validDeviceAccess, validDeviceKeys, validSignature,
} from "./dm-protocol.ts";
import { userSelection } from "./user-data.ts";
import { clearUnreachableUnread } from "./dm-unread.ts";
import { recordNotification } from "./notification-events.ts";
import { attachmentLimit, groupLimit, requestLimit, validReaction } from "./dm-protocol.ts";
import { previewIconForPost, previewImageForPost, previewsForPost } from "./link-previews.ts";
import { publishDmChange, publishDmDeviceChange } from "./dm-events.ts";
import { eraseDmMessage } from "./dm-removal.ts";
import { blockState } from "./blocks.ts";

const router = Router();
const previewAuthor = alias(users, "chat_preview_author");
type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Device = typeof dmDevices.$inferSelect;
type Conversation = typeof dmConversations.$inferSelect;
const publicDevice = {
  id: dmDevices.id,
  userId: dmDevices.userId,
  encryptionKey: dmDevices.encryptionKey,
  signingKey: dmDevices.signingKey,
  proof: dmDevices.proof,
  root: dmDevices.root,
  generation: dmDevices.generation,
  approvedBy: dmDevices.approvedBy,
  approval: dmDevices.approval,
  revokedAt: dmDevices.revokedAt,
  revokedBy: dmDevices.revokedBy,
  revocation: dmDevices.revocation,
};
const certified = or(eq(dmDevices.root, true), isNotNull(dmDevices.approvedBy));
const unreadMessageNotification = and(
  isNull(notifications.readAt),
  or(
    eq(notifications.kind, "dm_message"),
    and(
      eq(notifications.kind, "dm_invite"),
      // Older invites could be created without a message.
      exists(db.select({ id: dmMessages.id }).from(dmMessages).where(and(
        eq(dmMessages.conversationId, notifications.conversationId),
        sql`${dmMessages.id}::text = ${notifications.subject}`,
      ))),
    ),
  ),
);
const ownDevices = (userId: string) => eq(dmDevices.userId, userId);
const currentDevices = sql`exists (
  select 1 from users where users.id = ${dmDevices.userId} and users.dm_generation = ${dmDevices.generation}
)`;
const pending = and(eq(dmDevices.root, false), isNull(dmDevices.approvedBy), isNull(dmDevices.revokedAt));
const member = (userId: string) => memberOf(userId, dmConversations.id);
const expiryCutoff = () => new Date(Date.now() - pendingLifetime);
const inviteFields = { invitedBy: dmConversations.invitedBy, inviteStatus: dmConversations.inviteStatus };
const handleInput = z.string().toLowerCase().regex(/^[a-z0-9_]{3,32}$/);
const groupName = z.string().trim().min(1).max(64);
type Account = Awaited<ReturnType<typeof lockAccounts>>[number];
type Loaded = Awaited<ReturnType<typeof readConversation>>;

function requireAvailableAccounts(accounts: Account[], viewerId?: string) {
  if (accounts.length !== 2 || accounts.some(({ approvedAt, bannedAt }) => !approvedAt || bannedAt))
    throw new AuthError(403, "dm_conversation_unavailable");
  const opted = accounts.find(({ optedOut }) => optedOut);
  if (opted) throw new AuthError(403, opted.id === viewerId ? "dm_opted_out" : "dm_recipient_opted_out");
}

// Direct chats need both people available. Groups only need the viewer and skip members who can't receive.
function availableRecipients(conversation: Loaded, accounts: Account[], viewerId: string) {
  if (conversation.kind === "direct") {
    requireAvailableAccounts(accounts, viewerId);
    return accounts.map(({ id }) => id);
  }
  const viewer = accounts.find(({ id }) => id === viewerId);
  if (!viewer?.approvedAt || viewer.bannedAt) throw new AuthError(403, "dm_conversation_unavailable");
  if (viewer.optedOut) throw new AuthError(403, "dm_opted_out");
  return accounts.filter(({ approvedAt, bannedAt, optedOut }) => approvedAt && !bannedAt && !optedOut).map(({ id }) => id);
}

// Groups track invites per member; direct chats keep them on the conversation.
function inviteOf(conversation: Loaded, userId: string) {
  if (conversation.kind === "direct") return { invitedBy: conversation.invitedBy, inviteStatus: conversation.inviteStatus };
  const entry = conversation.members.find((row) => row.userId === userId);
  return { invitedBy: entry?.invitedBy ?? null, inviteStatus: entry?.status ?? "accepted" };
}

function peerOf(conversation: Loaded, userId: string) {
  return conversation.ids.find((id) => id !== userId) ?? userId;
}

function requireGroup(conversation: Loaded) {
  if (conversation.kind !== "group") throw new AuthError(400, "dm_group_required");
}

function requireManager(conversation: Loaded) {
  requireGroup(conversation);
  if (conversation.self.status !== "accepted" || conversation.self.role !== "owner") throw new AuthError(403, "dm_group_forbidden");
}

function isActive(device: Device) {
  return !device.revokedAt && (device.root || !!device.approval);
}

function requireActive(device: Device | undefined): asserts device is Device {
  if (!device || !isActive(device)) throw new AuthError(403, "dm_device_unverified");
}

async function requireDeviceAccess(req: Request, userId: string, deviceId: string, binding = "") {
  const device = await readDevice(userId, deviceId);
  requireActive(device);
  if (!validDeviceAccess(device, req.method, req.originalUrl, binding, req.get("x-dm-time"), req.get("x-dm-signature")))
    throw new AuthError(403, "invalid_dm_device_access");
  return device;
}

// Lock the same account rows in UUID order for roster writes and message sends.
async function lockAccounts(tx: Transaction, ids: string[]) {
  return tx.select({ id: users.id, bannedAt: users.bannedAt, approvedAt: users.approvedAt, generation: users.dmGeneration, optedOut: users.dmOptedOut })
    .from(users).where(inArray(users.id, ids)).orderBy(users.id).for("update");
}

function readDevice(userId: string, id: string, database: Transaction | typeof db = db) {
  return database.query.dmDevices.findFirst({ where: and(ownDevices(userId), currentDevices, eq(dmDevices.id, id)) });
}

async function readContext(req: Request) {
  const viewer = await requireApprovedUser(req);
  const id = parseInput(identifier, req.params.id);
  const deviceId = parseInput(identifier, req.query.device);
  const device = await requireDeviceAccess(req, viewer.id, deviceId);
  const conversation = await readConversation(viewer.id, id);
  return { conversation, device, viewer };
}

async function readConversation(userId: string, id: string, database: Transaction | typeof db = db) {
  const conversation = await database.query.dmConversations.findFirst({ where: and(member(userId), eq(dmConversations.id, id)) });
  if (!conversation) throw new AuthError(404, "dm_conversation_not_found");
  const members = await activeMembers(database, id);
  const self = members.find((row) => row.userId === userId);
  if (!self) throw new AuthError(404, "dm_conversation_not_found");
  return { ...conversation, members, self, ids: members.map((row) => row.userId) };
}

// Serialises roster changes and sends so the envelope check always sees the current members.
async function lockConversation(tx: Transaction, userId: string, id: string) {
  await tx.select({ id: dmConversations.id }).from(dmConversations).where(eq(dmConversations.id, id)).for("update");
  return readConversation(userId, id, tx);
}

router.use((_req, res, next) => {
  res.set("Cache-Control", "no-store");
  next();
});

router.get("/preferences", async (req, res) => {
  const viewer = await requireApprovedUser(req);
  const [row] = await db.select({ optedOut: users.dmOptedOut, readReceipts: users.dmReadReceipts }).from(users).where(eq(users.id, viewer.id));
  res.json({ enabled: !row?.optedOut, readReceipts: row?.readReceipts ?? true });
});

// Turning receipts off hides yours from others and theirs from you; it does not affect unread counts.
router.put("/preferences/read-receipts", async (req, res) => {
  const viewer = await requireUser(req);
  const { enabled } = parseInput(z.strictObject({ enabled: z.boolean() }), req.body);
  await db.update(users).set({ dmReadReceipts: enabled }).where(eq(users.id, viewer.id));
  res.sendStatus(204);
});

router.put("/preferences", async (req, res) => {
  const viewer = await requireUser(req);
  const { deviceId, enabled } = parseInput(z.strictObject({ deviceId: identifier, enabled: z.boolean() }), req.body);
  await requireDeviceAccess(req, viewer.id, deviceId, enabled ? "on" : "off");
  await db.transaction(async (tx) => {
    await lockAccounts(tx, [viewer.id]);
    await tx.update(users).set({ dmOptedOut: !enabled }).where(eq(users.id, viewer.id));
    await publishDmDeviceChange(tx, viewer.id);
  });
  res.sendStatus(204);
});

router.get("/devices", async (req, res) => {
  const viewer = await requireApprovedUser(req);
  const devices = await db.select({ ...publicDevice, label: dmDevices.label, kind: dmDevices.kind, recovery: dmDevices.recovery, createdAt: dmDevices.createdAt })
    .from(dmDevices).where(and(ownDevices(viewer.id), currentDevices, or(certified, and(pending, gt(dmDevices.createdAt, expiryCutoff())))))
    .orderBy(asc(dmDevices.createdAt));
  res.json({ devices });
});

router.post("/devices", async (req, res) => {
  const viewer = await requireUser(req);
  const input = parseInput(newDevice, req.body);
  const registration = { ...input, userId: viewer.id };
  if (!validDeviceKeys(registration)) throw new AuthError(400, "invalid_dm_device_key");

  await db.transaction(async (tx) => {
    const [account] = await lockAccounts(tx, [viewer.id]);
    if (!account?.approvedAt || account.bannedAt) throw new AuthError(403, "dm_conversation_unavailable");
    const roster = and(ownDevices(viewer.id), eq(dmDevices.generation, account.generation));
    await tx.delete(dmDevices).where(and(roster, pending, lt(dmDevices.createdAt, expiryCutoff())));
    const devices = await tx.select().from(dmDevices).where(roster);
    const existing = await tx.query.dmDevices.findFirst({ where: and(ownDevices(viewer.id), eq(dmDevices.id, input.id)) });
    if (existing) {
      if (existing.signingKey !== input.signingKey || existing.encryptionKey !== input.encryptionKey)
        throw new AuthError(409, "invalid_dm_device_key");
      if (existing.revokedAt || existing.generation !== account.generation) throw new AuthError(403, "dm_device_revoked");
      return;
    }
    if (registration.recovery && !devices.length) throw new AuthError(400, "invalid_dm_request");
    if (devices.length >= directoryLimit || devices.filter((device) => !device.root && !device.approval).length >= deviceLimit)
      throw new AuthError(409, "dm_device_limit");
    const inserted = await tx.insert(dmDevices).values({ ...registration, root: devices.length === 0, generation: account.generation })
      .onConflictDoNothing().returning({ id: dmDevices.id });
    if (!inserted.length) throw new AuthError(409, "invalid_dm_device_key");
    if (!devices.length) await publishDmDeviceChange(tx, viewer.id);
    else await publishDmChange(tx, viewer.id, { type: "devices" });
  });
  res.sendStatus(204);
});

router.patch("/devices/:id", async (req, res) => {
  const viewer = await requireUser(req);
  const targetId = parseInput(identifier, req.params.id);
  const input = parseInput(deviceUpdate, req.body);
  await requireDeviceAccess(req, viewer.id, input.deviceId, JSON.stringify(req.body));
  await db.transaction(async (tx) => {
    await lockAccounts(tx, [viewer.id]);
    const actor = await readDevice(viewer.id, input.deviceId, tx);
    requireActive(actor);
    const target = await readDevice(viewer.id, targetId, tx);
    if (!target || target.revokedAt) throw new AuthError(404, "dm_device_not_found");
    const changes = {
      ...(input.label !== undefined && input.label !== target.label ? { label: input.label } : {}),
      ...(input.kind !== undefined && input.kind !== target.kind ? { kind: input.kind } : {}),
    };
    if (!Object.keys(changes).length) return;
    await tx.update(dmDevices).set(changes).where(eq(dmDevices.id, target.id));
    await publishDmDeviceChange(tx, viewer.id);
  });
  res.sendStatus(204);
});

router.post("/devices/reset", async (req, res) => {
  const viewer = await requireUser(req);
  const { previousRootId, ...input } = parseInput(newDevice.extend({ previousRootId: identifier }), req.body);
  const registration = { ...input, userId: viewer.id };
  if (!validDeviceKeys(registration)) throw new AuthError(400, "invalid_dm_device_key");

  await db.transaction(async (tx) => {
    const [account] = await lockAccounts(tx, [viewer.id]);
    if (!account?.approvedAt || account.bannedAt) throw new AuthError(403, "dm_conversation_unavailable");
    const roster = and(ownDevices(viewer.id), eq(dmDevices.generation, account.generation));
    const root = await tx.query.dmDevices.findFirst({ where: and(roster, eq(dmDevices.root, true)) });
    if (root?.id === input.id && root.signingKey === input.signingKey && root.encryptionKey === input.encryptionKey) return;
    if (root?.id !== previousRootId) throw new AuthError(409, "dm_identity_changed");
    const existing = await tx.query.dmDevices.findFirst({ where: eq(dmDevices.id, input.id) });
    if (existing && (existing.userId !== viewer.id || existing.generation !== account.generation ||
      isActive(existing) || existing.revokedAt ||
      existing.signingKey !== input.signingKey || existing.encryptionKey !== input.encryptionKey))
      throw new AuthError(409, "invalid_dm_device_key");
    const generation = account.generation + 1;
    if (existing) {
      await tx.update(dmDevices).set({ generation, root: true }).where(eq(dmDevices.id, existing.id));
    } else {
      await tx.insert(dmDevices).values({ ...registration, generation, root: true });
    }
    await tx.delete(dmDevices).where(and(roster, pending));
    await tx.update(users).set({ dmGeneration: generation }).where(eq(users.id, viewer.id));
    await announceIdentityChange(tx, viewer.id, input.id);
    await publishDmDeviceChange(tx, viewer.id);
  });
  res.sendStatus(204);
});

/**
 * Notes the new security code in each of the user's chats, like "X's security code changed".
 * The notes don't bump the chat or notify anyone; clients accept the new code on their own.
 */
async function announceIdentityChange(tx: Transaction, userId: string, deviceId: string) {
  const conversations = await tx.select({ id: dmMembers.conversationId }).from(dmMembers)
    .innerJoin(dmConversations, eq(dmConversations.id, dmMembers.conversationId))
    .where(and(eq(dmMembers.userId, userId), isNull(dmMembers.leftAt), isNotNull(dmConversations.lastMessageAt)));
  for (const { id } of conversations) {
    const messageId = await insertSystemMessage(tx, id, deviceId, { type: "identity_changed", actorId: userId });
    for (const memberId of await activeMemberIds(tx, id))
      await publishDmChange(tx, memberId, { type: "conversation", id, roster: false, message: messageId });
  }
}

const backfillQuery = z.strictObject({
  device: identifier,
  after: z.string().regex(/^[1-9][0-9]{0,18}$/).transform((value) => BigInt(value))
    .refine((value) => value <= 9_223_372_036_854_775_807n).optional(),
});

router.get("/devices/:targetId/backfill", async (req, res) => {
  const viewer = await requireApprovedUser(req);
  const targetId = parseInput(identifier, req.params.targetId);
  const { device: actorId, after } = parseInput(backfillQuery, req.query);
  const actor = await requireDeviceAccess(req, viewer.id, actorId);
  const target = await readDevice(viewer.id, targetId);
  requireActive(target);
  if (target.id === actor.id) throw new AuthError(400, "invalid_dm_request");
  const rows = await db.select({
    id: dmMessages.id, conversationId: dmMessages.conversationId, senderId: dmMessages.senderId,
    senderDeviceId: dmMessages.senderDeviceId, version: dmMessages.version, sequence: dmMessages.sequence,
    envelope: sql<string>`(${dmMessages.envelopes} ->> ${actor.id}::text)`,
  }).from(dmMessages)
    .innerJoin(dmMembers, and(
      eq(dmMembers.conversationId, dmMessages.conversationId), eq(dmMembers.userId, viewer.id),
      isNull(dmMembers.leftAt), gt(dmMessages.sequence, dmMembers.joinedSequence),
    ))
    .where(and(
      eq(dmMessages.kind, "user"), isNull(dmMessages.deletedAt),
      sql`jsonb_exists(${dmMessages.envelopes}, ${actor.id})`,
      sql`not jsonb_exists(${dmMessages.envelopes}, ${target.id})`,
      after !== undefined ? gt(dmMessages.sequence, after) : undefined,
    ))
    .orderBy(asc(dmMessages.sequence)).limit(backfillLimit + 1);
  const page = rows.slice(0, backfillLimit);
  res.json({
    messages: page.map((row) => ({ ...row, sequence: String(row.sequence) })),
    more: rows.length > backfillLimit,
  });
});

router.post("/devices/:targetId/envelopes", async (req, res) => {
  const viewer = await requireUser(req);
  const targetId = parseInput(identifier, req.params.targetId);
  const { deviceId, items } = parseInput(envelopeBatch, req.body);
  await requireDeviceAccess(req, viewer.id, deviceId, envelopeBinding(items));
  if (deviceId === targetId) throw new AuthError(400, "invalid_dm_request");
  let stored = 0;
  await db.transaction(async (tx) => {
    await lockAccounts(tx, [viewer.id]);
    const [actor, target] = await Promise.all([readDevice(viewer.id, deviceId, tx), readDevice(viewer.id, targetId, tx)]);
    requireActive(actor);
    requireActive(target);
    for (const { messageId, envelope } of items) {
      const result = await tx.execute(sql`
        update dm_messages m set envelopes = m.envelopes || jsonb_build_object(${target.id}::text, ${envelope}::text)
        where m.id = ${messageId} and m.kind = 'user' and m.deleted_at is null
          and jsonb_exists(m.envelopes, ${actor.id}) and not jsonb_exists(m.envelopes, ${target.id})
          and exists (
            select 1 from dm_members dm where dm.conversation_id = m.conversation_id
              and dm.user_id = ${viewer.id} and dm.left_at is null and m.sequence > dm.joined_sequence
          )
        returning m.id`);
      stored += result.rows.length;
    }
  });
  res.json({ stored });
});

async function readHistoryTarget(viewerId: string, id: string, targetId: string) {
  const conversation = await readConversation(viewerId, id);
  if (conversation.kind !== "group" || conversation.self.status !== "accepted") throw new AuthError(403, "dm_group_forbidden");
  const target = await db.query.dmDevices.findFirst({ where: and(eq(dmDevices.id, targetId), currentDevices) });
  requireActive(target);
  const owner = conversation.members.find((row) => row.userId === target.userId);
  if (!owner || owner.status !== "accepted" || owner.userId === viewerId) throw new AuthError(404, "dm_device_not_found");
  return { conversation, target };
}

router.get("/conversations/:id/devices/:targetId/backfill", async (req, res) => {
  const viewer = await requireApprovedUser(req);
  const id = parseInput(identifier, req.params.id);
  const targetId = parseInput(identifier, req.params.targetId);
  const { device: actorId, after } = parseInput(backfillQuery, req.query);
  const actor = await requireDeviceAccess(req, viewer.id, actorId);
  const { conversation, target } = await readHistoryTarget(viewer.id, id, targetId);
  const rows = await db.select({
    id: dmMessages.id, conversationId: dmMessages.conversationId, senderId: dmMessages.senderId,
    senderDeviceId: dmMessages.senderDeviceId, version: dmMessages.version, sequence: dmMessages.sequence,
    envelope: sql<string>`(${dmMessages.envelopes} ->> ${actor.id}::text)`,
  }).from(dmMessages).where(and(
    eq(dmMessages.conversationId, conversation.id), eq(dmMessages.kind, "user"), isNull(dmMessages.deletedAt),
    gt(dmMessages.sequence, conversation.self.joinedSequence),
    sql`jsonb_exists(${dmMessages.envelopes}, ${actor.id})`,
    sql`not jsonb_exists(${dmMessages.envelopes}, ${target.id})`,
    after !== undefined ? gt(dmMessages.sequence, after) : undefined,
  )).orderBy(asc(dmMessages.sequence)).limit(backfillLimit + 1);
  const page = rows.slice(0, backfillLimit);
  res.json({ messages: page.map((row) => ({ ...row, sequence: String(row.sequence) })), more: rows.length > backfillLimit });
});

router.post("/conversations/:id/devices/:targetId/envelopes", async (req, res) => {
  const viewer = await requireUser(req);
  const id = parseInput(identifier, req.params.id);
  const targetId = parseInput(identifier, req.params.targetId);
  const { deviceId, items } = parseInput(envelopeBatch, req.body);
  await requireDeviceAccess(req, viewer.id, deviceId, envelopeBinding(items));
  let stored = 0;
  await db.transaction(async (tx) => {
    await lockAccounts(tx, [viewer.id]);
    const actor = await readDevice(viewer.id, deviceId, tx);
    requireActive(actor);
    const { conversation, target } = await readHistoryTarget(viewer.id, id, targetId);
    for (const { messageId, envelope } of items) {
      const result = await tx.execute(sql`
        update dm_messages m set envelopes = m.envelopes || jsonb_build_object(${target.id}::text, ${envelope}::text)
        where m.id = ${messageId} and m.conversation_id = ${conversation.id} and m.kind = 'user' and m.deleted_at is null
          and jsonb_exists(m.envelopes, ${actor.id}) and not jsonb_exists(m.envelopes, ${target.id})
          and m.sequence > ${conversation.self.joinedSequence}
        returning m.id`);
      stored += result.rows.length;
    }
  });
  res.json({ stored });
});

router.post("/devices/:id/:action", async (req, res) => {
  const viewer = await requireUser(req);
  const targetId = parseInput(identifier, req.params.id);
  const action = parseInput(z.enum(["approve", "revoke"]), req.params.action);
  const { actorId, signature } = parseInput(deviceAction, req.body);
  if (actorId === targetId) throw new AuthError(400, "invalid_dm_request");

  await db.transaction(async (tx) => {
    await lockAccounts(tx, [viewer.id]);
    const devices = await tx.select().from(dmDevices).where(and(ownDevices(viewer.id), currentDevices));
    const actor = devices.find(({ id }) => id === actorId);
    const target = devices.find(({ id }) => id === targetId);
    requireActive(actor);
    if (!target) throw new AuthError(404, "dm_device_not_found");
    const payload = action === "approve" ? deviceApproval(actor.id, target) : deviceRevocation(actor.id, viewer.id, target.id);
    if (!validSignature(actor.signingKey, payload, signature)) throw new AuthError(403, "invalid_dm_signature");

    if (action === "revoke") {
      if (isActive(target)) {
        await tx.update(dmDevices).set({ revokedAt: new Date(), revokedBy: actor.id, revocation: signature })
          .where(eq(dmDevices.id, target.id));
        await publishDmDeviceChange(tx, viewer.id);
      }
      return;
    }
    if (target.revokedAt || target.root) throw new AuthError(409, "dm_device_unavailable");
    if (target.approval) return;
    if (target.createdAt <= expiryCutoff()) throw new AuthError(409, "dm_device_unavailable");
    if (!target.recovery && devices.filter((device) => isActive(device) && !device.recovery).length >= deviceLimit)
      throw new AuthError(409, "dm_device_limit");
    await tx.update(dmDevices).set({ approvedBy: actor.id, approval: signature }).where(eq(dmDevices.id, target.id));
    await publishDmDeviceChange(tx, viewer.id);
  });
  res.sendStatus(204);
});

router.get("/conversations", async (req, res) => {
  const viewer = await requireApprovedUser(req);
  await requireDeviceAccess(req, viewer.id, parseInput(identifier, req.query.device));
  const unreadByConversation = db.select({
    id: notifications.conversationId,
    count: sql<number>`count(*)::int`.as("unread_count"),
  }).from(notifications).where(and(
    eq(notifications.recipientId, viewer.id), unreadMessageNotification,
  )).groupBy(notifications.conversationId).as("dm_unread");
  const self = alias(dmMembers, "dm_self");
  const direct = eq(dmConversations.kind, "direct");
  const rows = await db.select({
    id: dmConversations.id, kind: dmConversations.kind, name: dmConversations.name,
    lastMessageAt: dmConversations.lastMessageAt, role: self.role,
    muted: sql<boolean>`${self.mutedAt} is not null`,
    invitedBy: sql<string | null>`case when ${direct} then ${dmConversations.invitedBy} else ${self.invitedBy} end`,
    inviteStatus: sql<"pending" | "accepted" | "declined">`case when ${direct} then ${dmConversations.inviteStatus}::text else ${self.status}::text end`,
    unread: sql<number>`coalesce(${unreadByConversation.count}, 0)`,
    requestSent: sql<number>`case when ${direct} and ${dmConversations.inviteStatus} = 'pending' and ${dmConversations.invitedBy} = ${viewer.id}
      then (select count(*)::int from ${dmMessages} where ${dmMessages.conversationId} = ${dmConversations.id}
        and ${dmMessages.senderId} = ${viewer.id} and ${dmMessages.deletedAt} is null)
      else 0 end`,
  })
    .from(dmConversations)
    .innerJoin(self, and(eq(self.conversationId, dmConversations.id), eq(self.userId, viewer.id), isNull(self.leftAt)))
    .leftJoin(unreadByConversation, eq(unreadByConversation.id, dmConversations.id))
    .where(and(isNull(self.hiddenAt), or(
      eq(dmConversations.kind, "group"),
      and(direct, or(
        and(eq(dmConversations.inviteStatus, "accepted"), isNotNull(dmConversations.lastMessageAt)),
        and(eq(dmConversations.inviteStatus, "accepted"), isNotNull(dmConversations.invitedBy)),
        and(eq(dmConversations.invitedBy, viewer.id), inArray(dmConversations.inviteStatus, ["pending", "declined"])),
        and(isNotNull(dmConversations.invitedBy), sql`${dmConversations.invitedBy} <> ${viewer.id}`, isNotNull(dmConversations.lastMessageAt),
          inArray(dmConversations.inviteStatus, ["pending", "declined"])),
      )),
    )))
    .orderBy(sql`${dmConversations.lastMessageAt} desc nulls last`, desc(dmConversations.id));
  const roster = rows.length ? await db.select({ conversationId: dmMembers.conversationId, role: dmMembers.role, status: dmMembers.status, user: userSelection })
    .from(dmMembers).innerJoin(users, eq(users.id, dmMembers.userId))
    .where(and(inArray(dmMembers.conversationId, rows.map(({ id }) => id)), isNull(dmMembers.leftAt)))
    .orderBy(dmMembers.joinedAt, dmMembers.userId) : [];
  const conversations = rows.flatMap((row) => {
    const members = roster.filter(({ conversationId }) => conversationId === row.id)
      .map(({ user, role, status }) => ({ ...user, role, status }));
    const peer = row.kind === "direct" ? roster.find(({ conversationId, user }) => conversationId === row.id && user.id !== viewer.id)?.user : null;
    if (row.kind === "direct" && !peer) return [];
    return [{ ...row, peer: peer ?? null, members }];
  });
  res.json({ conversations });
});

router.get("/muted", async (req, res) => {
  const viewer = await requireApprovedUser(req);
  const rows = await db.select({ id: dmMembers.conversationId }).from(dmMembers)
    .where(and(eq(dmMembers.userId, viewer.id), isNull(dmMembers.leftAt), isNotNull(dmMembers.mutedAt)));
  res.json({ ids: rows.map(({ id }) => id) });
});

router.get("/conversations/:id/unread-messages", async (req, res) => {
  const viewer = await requireApprovedUser(req);
  const id = parseInput(identifier, req.params.id);
  await readConversation(viewer.id, id);
  await db.transaction(async (tx) => {
    if (await clearUnreachableUnread(tx, viewer.id, id))
      await publishDmChange(tx, viewer.id, { type: "conversation", id, roster: false, read: true });
  });
  const rows = await db.select({ subject: notifications.subject }).from(notifications).where(and(
    eq(notifications.recipientId, viewer.id), eq(notifications.conversationId, id), unreadMessageNotification,
  ));
  res.json({ ids: rows.flatMap(({ subject }) => subject ? [subject] : []) });
});

router.put("/conversations/:id/mute", async (req, res) => {
  const viewer = await requireUser(req);
  const id = parseInput(identifier, req.params.id);
  const { muted } = parseInput(z.strictObject({ muted: z.boolean() }), req.body);
  await readConversation(viewer.id, id);
  await db.transaction(async (tx) => {
    await tx.update(dmMembers).set({ mutedAt: muted ? new Date() : null })
      .where(and(eq(dmMembers.conversationId, id), eq(dmMembers.userId, viewer.id), isNull(dmMembers.leftAt)));
    await publishDmChange(tx, viewer.id, { type: "conversation", id, roster: true });
  });
  res.sendStatus(204);
});

router.get("/unread", async (req, res) => {
  const viewer = await requireApprovedUser(req);
  const [row] = await db.select({
    unread: sql<number>`count(*) filter (where ${dmConversations.inviteStatus} <> 'declined'
      and not (${notifications.kind}::text = any(${users.mutedNotificationKinds})))::int`,
    requests: sql<number>`count(distinct ${dmConversations.id}) filter (where
      (${dmConversations.kind} = 'direct' and ${dmConversations.inviteStatus} = 'pending') or
      (${dmConversations.kind} = 'group' and ${dmMembers.status} = 'pending'))::int`,
  })
    .from(notifications)
    .innerJoin(dmConversations, eq(dmConversations.id, notifications.conversationId))
    .innerJoin(dmMembers, and(eq(dmMembers.conversationId, dmConversations.id), eq(dmMembers.userId, notifications.recipientId), isNull(dmMembers.leftAt)))
    .innerJoin(users, eq(users.id, notifications.recipientId))
    .where(and(eq(notifications.recipientId, viewer.id), unreadMessageNotification));
  res.json({ unread: row?.unread ?? 0, requests: row?.requests ?? 0 });
});

// Looks up invitees by handle and rejects anyone the viewer can't start a chat with.
async function readInvitees(viewerId: string, handles: string[]) {
  const unique = [...new Set(handles)];
  const rows = await db.select({ id: users.id, handle: users.handle, approvedAt: users.approvedAt, bannedAt: users.bannedAt })
    .from(users).where(inArray(users.handle, unique));
  // Keep the order people were picked in, so "created with Bob and Carol" reads the way it was chosen.
  const found = unique.flatMap((handle) => rows.filter((row) => row.handle === handle));
  if (found.length !== unique.length || found.some(({ approvedAt, bannedAt }) => !approvedAt || bannedAt))
    throw new AuthError(404, "dm_user_not_found");
  if (found.some(({ id }) => id === viewerId)) throw new AuthError(400, "dm_self");
  for (const { id } of found) {
    const blocks = await blockState(db, viewerId, id);
    if (blocks.blocking || blocks.blockedBy) throw new AuthError(403, "dm_blocked");
  }
  return found.map(({ id }) => id);
}

function requireInviteesAvailable(accounts: Account[], inviteeIds: string[]) {
  for (const id of inviteeIds) {
    const account = accounts.find((row) => row.id === id);
    if (!account?.approvedAt || account.bannedAt) throw new AuthError(404, "dm_user_not_found");
    if (account.optedOut) throw new AuthError(403, "dm_recipient_opted_out");
  }
}

async function inviteToGroup(tx: Transaction, conversationId: string, actorId: string, inviteeIds: string[], messageId: string) {
  for (const recipientId of inviteeIds) {
    await recordNotification(tx, { recipientId, actorId, kind: "dm_invite", conversationId, subject: messageId });
  }
}

async function publishRoster(tx: Transaction, conversationId: string, userIds: Iterable<string>) {
  for (const userId of new Set(userIds)) await publishDmChange(tx, userId, { type: "conversation", id: conversationId, roster: true });
}

router.post("/conversations", async (req, res) => {
  const viewer = await requireUser(req);
  await limitUser("dm_conversation", viewer.id);
  if (req.body && typeof req.body === "object" && "handles" in req.body) {
    const { handles, name, deviceId } = parseInput(z.strictObject({
      handles: z.array(handleInput).min(1).max(groupLimit - 1),
      name: groupName.nullable().optional(),
      deviceId: identifier,
    }), req.body);
    await requireDeviceAccess(req, viewer.id, deviceId, JSON.stringify(req.body));
    const inviteeIds = await readInvitees(viewer.id, handles);
    const id = await db.transaction(async (tx) => {
      const accounts = await lockAccounts(tx, [viewer.id, ...inviteeIds]);
      const self = accounts.find((row) => row.id === viewer.id);
      if (!self?.approvedAt || self.bannedAt) throw new AuthError(403, "dm_conversation_unavailable");
      if (self.optedOut) throw new AuthError(403, "dm_opted_out");
      requireInviteesAvailable(accounts, inviteeIds);
      requireActive(await readDevice(viewer.id, deviceId, tx));
      const now = new Date();
      const [conversation] = await tx.insert(dmConversations)
        .values({ kind: "group", name: name ?? null, createdBy: viewer.id, lastMessageAt: now })
        .returning({ id: dmConversations.id });
      const conversationId = conversation!.id;
      await tx.insert(dmMembers).values([
        { conversationId, userId: viewer.id, role: "owner" as const, status: "accepted" as const },
        ...inviteeIds.map((userId) => ({ conversationId, userId, status: "pending" as const, invitedBy: viewer.id })),
      ]);
      const messageId = await insertSystemMessage(tx, conversationId, deviceId, { type: "created", actorId: viewer.id, targetIds: inviteeIds, name: name ?? null });
      await inviteToGroup(tx, conversationId, viewer.id, inviteeIds, messageId);
      await publishRoster(tx, conversationId, [viewer.id, ...inviteeIds]);
      return conversationId;
    });
    res.json({ id, peerId: null });
    return;
  }
  const { handle, deviceId } = parseInput(z.strictObject({ handle: handleInput, deviceId: identifier }), req.body);
  await requireDeviceAccess(req, viewer.id, deviceId, handle);
  const peer = await db.query.users.findFirst({ where: eq(users.handle, handle) });
  if (!peer || !peer.approvedAt || peer.bannedAt) throw new AuthError(404, "dm_user_not_found");
  const blocks = await blockState(db, viewer.id, peer.id);
  if (blocks.blocking || blocks.blockedBy) throw new AuthError(403, "dm_blocked");
  if (peer.id === viewer.id) throw new AuthError(400, "dm_self");
  const firstUserId = viewer.id < peer.id ? viewer.id : peer.id;
  const secondUserId = viewer.id < peer.id ? peer.id : viewer.id;
  const conversation = await db.transaction(async (tx) => {
    requireAvailableAccounts(await lockAccounts(tx, [firstUserId, secondUserId]), viewer.id);
    requireActive(await readDevice(viewer.id, deviceId, tx));
    const [inserted] = await tx.insert(dmConversations)
      .values({ firstUserId, secondUserId, invitedBy: viewer.id, inviteStatus: "pending" })
      .onConflictDoNothing({ target: [dmConversations.firstUserId, dmConversations.secondUserId] })
      .returning({ id: dmConversations.id });
    if (inserted) {
      await tx.insert(dmMembers).values([
        { conversationId: inserted.id, userId: firstUserId, invitedBy: viewer.id },
        { conversationId: inserted.id, userId: secondUserId, invitedBy: viewer.id },
      ]);
      return inserted;
    }
    const existing = await tx.query.dmConversations.findFirst({
      where: and(eq(dmConversations.firstUserId, firstUserId), eq(dmConversations.secondUserId, secondUserId)),
    });
    if (existing) {
      const [shown] = await tx.update(dmMembers).set({ hiddenAt: null }).where(and(
        eq(dmMembers.conversationId, existing.id), eq(dmMembers.userId, viewer.id), isNotNull(dmMembers.hiddenAt),
      )).returning({ userId: dmMembers.userId });
      if (shown) await publishDmChange(tx, viewer.id, { type: "conversation", id: existing.id, roster: true });
    }
    return existing;
  });
  if (!conversation) throw new AuthError(404, "dm_conversation_not_found");
  res.json({ id: conversation.id, peerId: peer.id });
});

router.get("/conversations/:id", async (req, res) => {
  const { conversation, viewer } = await readContext(req);
  const ids = conversation.ids;
  // People who left keep their name and keys here so their earlier messages still open; they get no new ones.
  const former = await db.select(userSelection).from(dmMembers).innerJoin(users, eq(users.id, dmMembers.userId))
    .where(and(eq(dmMembers.conversationId, conversation.id), isNotNull(dmMembers.leftAt)));
  const [accounts, devices, [sent]] = await Promise.all([
    db.select({ ...userSelection, optedOut: users.dmOptedOut, approvedAt: users.approvedAt, bannedAt: users.bannedAt })
      .from(users).where(inArray(users.id, ids)),
    db.select(publicDevice).from(dmDevices).where(and(inArray(dmDevices.userId, [...ids, ...former.map(({ id }) => id)]), certified)),
    conversation.kind === "direct" && conversation.inviteStatus === "pending"
      ? db.select({ value: sql<number>`count(*)::int` }).from(dmMessages).where(and(
        eq(dmMessages.conversationId, conversation.id), eq(dmMessages.senderId, conversation.invitedBy ?? viewer.id), isNull(dmMessages.deletedAt),
      ))
      : [],
  ]);
  const members = conversation.members.flatMap(({ userId, role, status, joinedSequence }) => {
    const account = accounts.find(({ id }) => id === userId);
    if (!account) return [];
    const { optedOut, approvedAt, bannedAt, ...user } = account;
    // Whether sends must include this member's devices; groups skip members who can't receive.
    const receives = conversation.kind === "direct" || (!!approvedAt && !bannedAt && !optedOut);
    return [{ ...user, role, status, joinedSequence: String(joinedSequence), receives }];
  });
  res.json({
    kind: conversation.kind, name: conversation.name,
    members, former, devices, ...inviteOf(conversation, viewer.id),
    selfOptedOut: accounts.some(({ id, optedOut }) => id === viewer.id && optedOut),
    peerOptedOut: conversation.kind === "direct" && accounts.some(({ id, optedOut }) => id !== viewer.id && optedOut),
    requestSent: sent?.value ?? 0,
  });
});

// Leaving hands ownership to a random member who has joined (anyone left if no one has), and deletes an empty group.
async function leaveGroup(tx: Transaction, conversation: Loaded, userId: string, deviceId: string) {
  const now = new Date();
  await tx.update(dmMembers).set({ leftAt: now, role: "member" })
    .where(and(eq(dmMembers.conversationId, conversation.id), eq(dmMembers.userId, userId)));
  await tx.update(notifications).set({ readAt: now }).where(and(
    eq(notifications.recipientId, userId), eq(notifications.conversationId, conversation.id), isNull(notifications.readAt),
  ));
  const remaining = conversation.members.filter((row) => row.userId !== userId);
  if (!remaining.length) {
    await tx.delete(dmConversations).where(eq(dmConversations.id, conversation.id));
    await publishDmChange(tx, userId, { type: "conversation", id: conversation.id, roster: true });
    return;
  }
  // Groups can have several owners; a new one is drawn only when the last owner leaves.
  if (conversation.members.find((row) => row.userId === userId)?.role === "owner" && !remaining.some(({ role }) => role === "owner")) {
    const joined = remaining.filter(({ status }) => status === "accepted");
    const pool = joined.length ? joined : remaining;
    const heir = pool[randomInt(pool.length)]!;
    await tx.update(dmMembers).set({ role: "owner" })
      .where(and(eq(dmMembers.conversationId, conversation.id), eq(dmMembers.userId, heir.userId)));
  }
  await insertSystemMessage(tx, conversation.id, deviceId, { type: "left", actorId: userId });
  await tx.update(dmConversations).set({ lastMessageAt: now }).where(eq(dmConversations.id, conversation.id));
  await publishRoster(tx, conversation.id, conversation.ids);
}

router.post("/conversations/:id/invite", async (req, res) => {
  const viewer = await requireUser(req);
  await limitUser("dm_conversation", viewer.id);
  const id = parseInput(identifier, req.params.id);
  const { deviceId, response } = parseInput(z.strictObject({
    deviceId: identifier, response: z.enum(["accepted", "declined"]),
  }), req.body);
  await requireDeviceAccess(req, viewer.id, deviceId, response);
  const conversation = await readConversation(viewer.id, id);
  if (conversation.kind === "group") {
    await db.transaction(async (tx) => {
      const current = await lockConversation(tx, viewer.id, id);
      requireActive(await readDevice(viewer.id, deviceId, tx));
      if (current.self.status !== "pending") {
        if (response === "accepted") return;
        throw new AuthError(409, "dm_invite_already_answered");
      }
      if (response === "declined") return leaveGroup(tx, current, viewer.id, deviceId);
      await tx.update(dmMembers).set({ status: "accepted", joinedSequence: 0n })
        .where(and(eq(dmMembers.conversationId, id), eq(dmMembers.userId, viewer.id)));
      await publishRoster(tx, id, current.ids);
    });
    res.sendStatus(204);
    return;
  }
  if (!conversation.invitedBy || conversation.invitedBy === viewer.id)
    throw new AuthError(403, "dm_invite_recipient_required");

  await db.transaction(async (tx) => {
    requireAvailableAccounts(await lockAccounts(tx, conversation.ids), viewer.id);
    requireActive(await readDevice(viewer.id, deviceId, tx));
    const [updated] = await tx.update(dmConversations).set({ inviteStatus: response })
      .where(and(eq(dmConversations.id, id), eq(dmConversations.inviteStatus, "pending")))
      .returning({ id: dmConversations.id });
    if (!updated) {
      const current = await tx.query.dmConversations.findFirst({ where: eq(dmConversations.id, id) });
      if (current?.inviteStatus !== response) throw new AuthError(409, "dm_invite_already_answered");
    }
    if (response === "declined") {
      await tx.update(notifications).set({ readAt: new Date() }).where(and(
        eq(notifications.recipientId, viewer.id), eq(notifications.conversationId, id), isNull(notifications.readAt),
      ));
    }
    if (updated) await publishRoster(tx, id, conversation.ids);
  });
  res.sendStatus(204);
});

router.post("/conversations/:id/unblock", async (req, res) => {
  const viewer = await requireUser(req);
  const id = parseInput(identifier, req.params.id);
  const { deviceId } = parseInput(z.strictObject({ deviceId: identifier }), req.body);
  await requireDeviceAccess(req, viewer.id, deviceId, "unblock");
  const conversation = await readConversation(viewer.id, id);
  if (conversation.kind !== "direct") throw new AuthError(400, "invalid_dm_request");
  if (!conversation.invitedBy || conversation.invitedBy === viewer.id)
    throw new AuthError(403, "dm_block_owner_required");
  await db.transaction(async (tx) => {
    requireAvailableAccounts(await lockAccounts(tx, conversation.ids), viewer.id);
    requireActive(await readDevice(viewer.id, deviceId, tx));
    const [updated] = await tx.update(dmConversations).set({ inviteStatus: "accepted" })
      .where(and(eq(dmConversations.id, id), eq(dmConversations.inviteStatus, "declined")))
      .returning({ id: dmConversations.id });
    if (updated) await publishRoster(tx, id, conversation.ids);
  });
  res.sendStatus(204);
});

router.post("/conversations/:id/close", async (req, res) => {
  const viewer = await requireUser(req);
  const id = parseInput(identifier, req.params.id);
  const { deviceId } = parseInput(z.strictObject({ deviceId: identifier }), req.body);
  await requireDeviceAccess(req, viewer.id, deviceId, "close");
  const conversation = await readConversation(viewer.id, id);
  await db.transaction(async (tx) => {
    await lockAccounts(tx, conversation.ids);
    await tx.update(dmMembers).set({ hiddenAt: new Date() })
      .where(and(eq(dmMembers.conversationId, id), eq(dmMembers.userId, viewer.id)));
    await publishDmChange(tx, viewer.id, { type: "conversation", id, roster: true });
  });
  res.sendStatus(204);
});

// Group management requests are signed over their exact JSON body.
async function readManagement<T extends z.ZodType<{ deviceId: string }>>(req: Request, schema: T) {
  const viewer = await requireUser(req);
  const id = parseInput(identifier, req.params.id);
  const input = parseInput(schema, req.body) as z.infer<T>;
  await requireDeviceAccess(req, viewer.id, input.deviceId, JSON.stringify(req.body));
  return { viewer, id, input };
}

router.put("/conversations/:id", async (req, res) => {
  const { viewer, id, input } = await readManagement(req, z.strictObject({ deviceId: identifier, name: groupName.nullable() }));
  await db.transaction(async (tx) => {
    const conversation = await lockConversation(tx, viewer.id, id);
    requireManager(conversation);
    if (conversation.name === input.name) return;
    await tx.update(dmConversations).set({ name: input.name, lastMessageAt: new Date() }).where(eq(dmConversations.id, id));
    await insertSystemMessage(tx, id, input.deviceId, { type: "renamed", actorId: viewer.id, name: input.name });
    await publishRoster(tx, id, conversation.ids);
  });
  res.sendStatus(204);
});

router.post("/conversations/:id/members", async (req, res) => {
  const { viewer, id, input } = await readManagement(req, z.strictObject({
    deviceId: identifier, handles: z.array(handleInput).min(1).max(groupLimit - 1),
  }));
  const inviteeIds = await readInvitees(viewer.id, input.handles);
  await db.transaction(async (tx) => {
    const conversation = await lockConversation(tx, viewer.id, id);
    requireManager(conversation);
    const added = inviteeIds.filter((userId) => !conversation.ids.includes(userId));
    if (!added.length) return;
    if (conversation.ids.length + added.length > groupLimit) throw new AuthError(409, "dm_group_limit");
    requireInviteesAvailable(await lockAccounts(tx, added), added);
    const joinedSequence = await latestSequence(tx, id);
    const now = new Date();
    for (const userId of added) {
      const values = { role: "member" as const, status: "pending" as const, invitedBy: viewer.id, joinedAt: now, joinedSequence, hiddenAt: null, leftAt: null };
      await tx.insert(dmMembers).values({ conversationId: id, userId, ...values })
        .onConflictDoUpdate({ target: [dmMembers.conversationId, dmMembers.userId], set: values });
    }
    const messageId = await insertSystemMessage(tx, id, input.deviceId, { type: "added", actorId: viewer.id, targetIds: added });
    await tx.update(dmConversations).set({ lastMessageAt: now }).where(eq(dmConversations.id, id));
    await inviteToGroup(tx, id, viewer.id, added, messageId);
    await publishRoster(tx, id, [...conversation.ids, ...added]);
  });
  res.sendStatus(204);
});

router.delete("/conversations/:id/members/:userId", async (req, res) => {
  const { viewer, id, input } = await readManagement(req, z.strictObject({ deviceId: identifier }));
  const targetId = parseInput(identifier, req.params.userId);
  if (targetId === viewer.id) throw new AuthError(400, "invalid_dm_request");
  await db.transaction(async (tx) => {
    const conversation = await lockConversation(tx, viewer.id, id);
    requireManager(conversation);
    const target = conversation.members.find(({ userId }) => userId === targetId);
    if (!target) throw new AuthError(404, "dm_member_not_found");
    // Owners are equals: none can remove another.
    if (target.role !== "member") throw new AuthError(403, "dm_group_forbidden");
    const now = new Date();
    await tx.update(dmMembers).set({ leftAt: now, role: "member" })
      .where(and(eq(dmMembers.conversationId, id), eq(dmMembers.userId, targetId)));
    await tx.update(notifications).set({ readAt: now }).where(and(
      eq(notifications.recipientId, targetId), eq(notifications.conversationId, id), isNull(notifications.readAt),
    ));
    await insertSystemMessage(tx, id, input.deviceId, { type: "removed", actorId: viewer.id, targetIds: [targetId] });
    await tx.update(dmConversations).set({ lastMessageAt: now }).where(eq(dmConversations.id, id));
    await publishRoster(tx, id, conversation.ids);
  });
  res.sendStatus(204);
});

router.put("/conversations/:id/members/:userId/role", async (req, res) => {
  const { viewer, id, input } = await readManagement(req, z.strictObject({ deviceId: identifier, role: z.literal("owner") }));
  const targetId = parseInput(identifier, req.params.userId);
  await db.transaction(async (tx) => {
    const conversation = await lockConversation(tx, viewer.id, id);
    requireManager(conversation);
    const target = conversation.members.find(({ userId }) => userId === targetId);
    if (!target) throw new AuthError(404, "dm_member_not_found");
    // Making someone an owner is one-way; owners can't demote each other.
    if (target.role === "owner") return;
    await tx.update(dmMembers).set({ role: input.role })
      .where(and(eq(dmMembers.conversationId, id), eq(dmMembers.userId, targetId)));
    await insertSystemMessage(tx, id, input.deviceId, { type: "promoted", actorId: viewer.id, targetIds: [targetId] });
    await publishRoster(tx, id, conversation.ids);
  });
  res.sendStatus(204);
});

router.post("/conversations/:id/leave", async (req, res) => {
  const { viewer, id, input } = await readManagement(req, z.strictObject({ deviceId: identifier }));
  await db.transaction(async (tx) => {
    const conversation = await lockConversation(tx, viewer.id, id);
    requireGroup(conversation);
    await leaveGroup(tx, conversation, viewer.id, input.deviceId);
  });
  res.sendStatus(204);
});

const cursor = z.string().regex(/^[1-9][0-9]{0,18}$/).transform((value) => BigInt(value))
  .refine((value) => value <= 9_223_372_036_854_775_807n);
const messageQuery = z.strictObject({ device: identifier, before: cursor.optional(), after: cursor.optional() })
  .refine(({ before, after }) => before === undefined || after === undefined);

function messageSelection(deviceId: string) {
  return {
    id: dmMessages.id, kind: dmMessages.kind, system: dmMessages.system,
    senderId: dmMessages.senderId, senderDeviceId: dmMessages.senderDeviceId,
    version: dmMessages.version, iv: dmMessages.iv, ciphertext: dmMessages.ciphertext, signature: dmMessages.signature,
    envelope: sql<string | null>`(${dmMessages.envelopes} ->> ${deviceId}::text)`,
    sequence: dmMessages.sequence, createdAt: dmMessages.createdAt, editedAt: dmMessages.editedAt,
  };
}

// A device sees messages encrypted for it plus the plaintext system events, from when its owner joined.
// Nobody sees the note about their own security code changing.
function visibleTo(conversation: Loaded, deviceId: string) {
  return and(
    eq(dmMessages.conversationId, conversation.id), isNull(dmMessages.deletedAt),
    gt(dmMessages.sequence, conversation.self.joinedSequence),
    or(sql`${messageSelection(deviceId).envelope} is not null`, eq(dmMessages.kind, "system")),
    sql`not (${dmMessages.kind} = 'system' and ${dmMessages.system} ->> 'type' = 'identity_changed' and ${dmMessages.senderId} = ${conversation.self.userId}::uuid)`,
  );
}

type Selected = { id: string; sequence: bigint };

function byMessage<T extends { messageId: string }>(rows: T[]) {
  const grouped = new Map<string, Omit<T, "messageId">[]>();
  for (const { messageId, ...row } of rows) {
    const entries = grouped.get(messageId);
    if (entries) entries.push(row);
    else grouped.set(messageId, [row]);
  }
  return grouped;
}

async function readsReceipts(userId: string) {
  const [row] = await db.select({ enabled: users.dmReadReceipts }).from(users).where(eq(users.id, userId));
  return row?.enabled ?? true;
}

// Receipts are reciprocal: only viewers who share theirs see them, and only from readers who share theirs.
async function callStatuses(messages: { id: string; system?: DmSystemEvent | null }[]) {
  const wanted = messages.flatMap(({ id, system }) => system?.type === "call" && system.callId ? [{ id, callId: system.callId }] : []);
  const found = new Map<string, { startedAt: string; endedAt: string | null; joinedIds: string[] }>();
  if (!wanted.length) return found;
  const callIds = wanted.map(({ callId }) => callId);
  const [calls, joined] = await Promise.all([
    db.select({ id: dmCalls.id, startedAt: dmCalls.startedAt, endedAt: dmCalls.endedAt }).from(dmCalls).where(inArray(dmCalls.id, callIds)),
    db.select({ callId: dmCallParticipants.callId, userId: dmCallParticipants.userId }).from(dmCallParticipants)
      .where(inArray(dmCallParticipants.callId, callIds)),
  ]);
  for (const { id, callId } of wanted) {
    const call = calls.find((row) => row.id === callId);
    if (!call) continue;
    found.set(id, {
      startedAt: call.startedAt.toISOString(),
      endedAt: call.endedAt?.toISOString() ?? null,
      joinedIds: joined.filter((row) => row.callId === callId).map((row) => row.userId),
    });
  }
  return found;
}

async function withReactions<T extends Selected>(messages: T[], viewerId: string) {
  if (!messages.length) return [];
  const ids = messages.map(({ id }) => id);
  const [reactions, votes, receipts] = await Promise.all([
    db.select({ messageId: dmReactions.messageId, userId: dmReactions.userId, emoji: dmReactions.emoji })
      .from(dmReactions).where(inArray(dmReactions.messageId, ids)),
    db.select({ messageId: dmPollVotes.messageId, userId: dmPollVotes.userId, option: dmPollVotes.option })
      .from(dmPollVotes).where(inArray(dmPollVotes.messageId, ids)),
    readsReceipts(viewerId).then((enabled) => enabled
      ? db.select({ messageId: dmReceipts.messageId, userId: dmReceipts.userId, readAt: dmReceipts.readAt })
        .from(dmReceipts).innerJoin(users, eq(users.id, dmReceipts.userId))
        .where(and(inArray(dmReceipts.messageId, ids), eq(users.dmReadReceipts, true)))
        .orderBy(dmReceipts.readAt)
      : []),
  ]);
  const calls = await callStatuses(messages as { id: string; system?: DmSystemEvent | null }[]);
  const reactionsByMessage = byMessage(reactions);
  const votesByMessage = byMessage(votes);
  const receiptsByMessage = byMessage(receipts);
  return messages.map((message) => ({
    ...message, sequence: String(message.sequence),
    ...(calls.has(message.id) ? { call: calls.get(message.id) } : {}),
    reactions: reactionsByMessage.get(message.id) ?? [],
    votes: votesByMessage.get(message.id) ?? [],
    readBy: receiptsByMessage.get(message.id) ?? [],
  }));
}

const messageParams = z.strictObject({ id: identifier, messageId: identifier });

router.get("/notification-previews/:id", async (req, res) => {
  const viewer = await requireApprovedUser(req);
  const id = parseInput(identifier, req.params.id);
  const device = await requireDeviceAccess(req, viewer.id, parseInput(identifier, req.query.device));
  const selection = messageSelection(device.id);
  const [event] = await db.select({
    conversationId: dmMessages.conversationId,
    message: selection,
    author: { displayName: previewAuthor.displayName, handle: previewAuthor.handle },
  })
    .from(notifications)
    .innerJoin(users, eq(users.id, notifications.recipientId))
    .innerJoin(previewAuthor, eq(previewAuthor.id, notifications.actorId))
    .innerJoin(dmMessages, and(
      eq(dmMessages.conversationId, notifications.conversationId),
      eq(dmMessages.senderId, notifications.actorId),
      sql`${dmMessages.id}::text = ${notifications.subject}`,
    ))
    .where(and(
      eq(notifications.id, id), eq(notifications.recipientId, viewer.id), eq(notifications.kind, "dm_message"),
      eq(users.hideNotificationContent, false), sql`${selection.envelope} is not null`,
    ));
  if (!event) {
    res.sendStatus(204);
    return;
  }
  const { conversationId, message, author } = event;
  const conversation = await readConversation(viewer.id, conversationId);
  const devices = await db.select(publicDevice).from(dmDevices)
    .where(and(inArray(dmDevices.userId, [viewer.id, message.senderId]), certified, currentDevices));
  res.json({ conversationId, group: conversation.kind === "group", author, devices, message: { ...message, sequence: String(message.sequence) } });
});

router.get("/conversations/:id/messages", async (req, res) => {
  const { before, after } = parseInput(messageQuery, req.query);
  const { conversation, device, viewer } = await readContext(req);
  const selection = messageSelection(device.id);
  const limit = 40;
  const messages = await db.select(selection).from(dmMessages).where(and(
    visibleTo(conversation, device.id),
    before !== undefined ? lt(dmMessages.sequence, before) : undefined,
    after !== undefined ? gt(dmMessages.sequence, after) : undefined,
  )).orderBy(after === undefined ? desc(dmMessages.sequence) : asc(dmMessages.sequence)).limit(limit + 1);
  const page = messages.slice(0, limit);
  if (after === undefined) page.reverse();
  res.json({ messages: await withReactions(page, viewer.id), more: messages.length > limit });
});

router.get("/conversations/:id/messages/:messageId", async (req, res) => {
  const { messageId } = parseInput(messageParams, req.params);
  const { conversation, device, viewer } = await readContext(req);
  const selection = messageSelection(device.id);
  const [message] = await db.select(selection).from(dmMessages).where(and(
    eq(dmMessages.id, messageId), visibleTo(conversation, device.id),
  ));
  if (!message) throw new AuthError(404, "dm_message_not_found");
  res.json({ message: (await withReactions([message], viewer.id))[0] });
});

// Clears every unread chat notification in chats the viewer is in, including ones for messages this
// device can't open (sent before a chat reset). It sends no read receipts, since nothing was shown.
// Requests and pending group invites are left alone so they stay under Requests.
router.put("/read", async (req, res) => {
  const viewer = await requireUser(req);
  const { deviceId } = parseInput(z.strictObject({ deviceId: identifier }), req.body);
  await requireDeviceAccess(req, viewer.id, deviceId, JSON.stringify(req.body));
  const joined = db.select({ id: dmMembers.conversationId }).from(dmMembers)
    .innerJoin(dmConversations, eq(dmConversations.id, dmMembers.conversationId))
    .where(and(
      eq(dmMembers.userId, viewer.id), isNull(dmMembers.leftAt),
      or(
        and(eq(dmConversations.kind, "group"), eq(dmMembers.status, "accepted")),
        and(eq(dmConversations.kind, "direct"), eq(dmConversations.inviteStatus, "accepted")),
      ),
    ));
  await db.transaction(async (tx) => {
    const updated = await tx.update(notifications).set({ readAt: new Date() }).where(and(
      eq(notifications.recipientId, viewer.id), isNull(notifications.readAt),
      inArray(notifications.kind, ["dm_message", "dm_invite"]), inArray(notifications.conversationId, joined),
    )).returning({ conversationId: notifications.conversationId });
    const ids = new Set(updated.flatMap(({ conversationId }) => conversationId ? [conversationId] : []));
    for (const id of ids) await publishDmChange(tx, viewer.id, { type: "conversation", id, roster: false, read: true });
  });
  res.sendStatus(204);
});

router.put("/conversations/:id/read", async (req, res) => {
  const viewer = await requireUser(req);
  const id = parseInput(identifier, req.params.id);
  const { deviceId, messageIds } = parseInput(z.strictObject({
    deviceId: identifier, messageIds: z.array(identifier).min(1).max(40),
  }), req.body);
  const device = await requireDeviceAccess(req, viewer.id, deviceId, JSON.stringify(messageIds));
  const conversation = await readConversation(viewer.id, id);
  const delivered = await db.select({ id: dmMessages.id, senderId: dmMessages.senderId, sequence: dmMessages.sequence })
    .from(dmMessages).where(and(visibleTo(conversation, device.id), inArray(dmMessages.id, messageIds)));
  if (!delivered.length) {
    res.sendStatus(204);
    return;
  }
  // System events have no envelope to show on screen, so reading past one counts as reading it.
  const newest = delivered.reduce((max, { sequence }) => sequence > max ? sequence : max, 0n);
  const systemIds = db.select({ subject: sql`${dmMessages.id}::text` }).from(dmMessages).where(and(
    eq(dmMessages.conversationId, id), eq(dmMessages.kind, "system"), lte(dmMessages.sequence, newest),
  ));
  await db.transaction(async (tx) => {
    await lockAccounts(tx, [viewer.id]);
    requireActive(await readDevice(viewer.id, device.id, tx));
    const now = new Date();
    const updated = await tx.update(notifications).set({ readAt: now }).where(and(
      eq(notifications.recipientId, viewer.id), eq(notifications.conversationId, conversation.id),
      inArray(notifications.kind, ["dm_message", "dm_invite"]), isNull(notifications.readAt),
      or(inArray(notifications.subject, delivered.map((message) => message.id)), inArray(notifications.subject, systemIds)),
    )).returning({ id: notifications.id });
    const unreachable = await clearUnreachableUnread(tx, viewer.id, conversation.id);
    if (updated.length || unreachable) await publishDmChange(tx, viewer.id, { type: "conversation", id: conversation.id, roster: false, read: true });
    const others = delivered.filter(({ senderId }) => senderId !== viewer.id);
    const receipts = others.length ? await tx.insert(dmReceipts)
      .values(others.map((message) => ({ messageId: message.id, userId: viewer.id, readAt: now })))
      .onConflictDoNothing().returning({ messageId: dmReceipts.messageId }) : [];
    if (receipts.length && await readsReceipts(viewer.id)) {
      for (const userId of conversation.ids) {
        if (userId !== viewer.id) await publishDmChange(tx, userId, { type: "conversation", id: conversation.id, roster: false, receipts: true });
      }
    }
  });
  res.sendStatus(204);
});

// Envelopes must cover exactly the current devices of every member who can receive.
async function recipientDevices(tx: Transaction, conversation: Loaded, accounts: Account[], viewerId: string) {
  const ids = availableRecipients(conversation, accounts, viewerId);
  const devices = (await tx.select().from(dmDevices).where(and(inArray(dmDevices.userId, ids), certified, currentDevices))).filter(isActive);
  return { ids, devices };
}

function requireEnvelopes(input: { envelopes: Record<string, string> }, devices: Device[]) {
  if (Object.keys(input.envelopes).length !== devices.length || devices.some((device) => !Object.hasOwn(input.envelopes, device.id)))
    throw new AuthError(409, "dm_device_roster_changed");
}

// Direct chats keep invites and blocks on the pair; group members can post once they have accepted.
async function requireCanPost(tx: Transaction, conversation: Loaded, viewerId: string) {
  if (conversation.kind === "group") {
    if (conversation.self.status !== "accepted") throw new AuthError(409, "dm_invite_required");
    return;
  }
  if (conversation.inviteStatus === "declined") throw new AuthError(403, "dm_blocked");
  const blocks = await blockState(tx, viewerId, peerOf(conversation, viewerId));
  if (blocks.blocking || blocks.blockedBy) throw new AuthError(403, "dm_blocked");
  if (conversation.inviteStatus === "pending") {
    if (conversation.invitedBy !== viewerId) throw new AuthError(409, "dm_invite_required");
    const [sent] = await tx.select({ value: sql<number>`count(*)::int` }).from(dmMessages)
      .where(and(eq(dmMessages.conversationId, conversation.id), eq(dmMessages.senderId, viewerId), isNull(dmMessages.deletedAt)));
    if ((sent?.value ?? 0) >= requestLimit) throw new AuthError(409, "dm_request_limit");
  } else if (conversation.inviteStatus !== "accepted") throw new AuthError(409, "dm_invite_required");
}

router.post("/conversations/:id/messages", async (req, res) => {
  const viewer = await requireUser(req);
  await limitUser("dm_message", viewer.id);
  const id = parseInput(identifier, req.params.id);
  const input = parseInput(messageInput, req.body);
  await readConversation(viewer.id, id);

  await db.transaction(async (tx) => {
    const conversation = await lockConversation(tx, viewer.id, id);
    const accounts = await lockAccounts(tx, conversation.ids);
    const previous = await tx.query.dmMessages.findFirst({
      columns: { conversationId: true, senderId: true, senderDeviceId: true },
      where: eq(dmMessages.id, input.id),
    });
    if (previous?.conversationId === id && previous.senderId === viewer.id && previous.senderDeviceId === input.senderDeviceId) {
      const sender = await readDevice(viewer.id, input.senderDeviceId, tx);
      requireActive(sender);
      if (!validSignature(sender.signingKey, messageProof(id, viewer.id, input), input.signature))
        throw new AuthError(403, "invalid_dm_signature");
      return;
    }
    const { ids, devices } = await recipientDevices(tx, conversation, accounts, viewer.id);
    await requireCanPost(tx, conversation, viewer.id);
    const sender = devices.find((device) => device.id === input.senderDeviceId && device.userId === viewer.id);
    requireActive(sender);
    if (!validSignature(sender.signingKey, messageProof(id, viewer.id, input), input.signature))
      throw new AuthError(403, "invalid_dm_signature");
    if (previous) throw new AuthError(409, "dm_message_id_used");
    if (conversation.kind === "direct" && ids.some((userId) => !devices.some((device) => device.userId === userId)))
      throw new AuthError(409, "dm_recipient_not_enrolled");
    requireEnvelopes(input, devices);
    const now = new Date();
    const { attachmentId, ...fields } = input;
    const inserted = await tx.insert(dmMessages).values({ ...fields, conversationId: id, senderId: viewer.id, createdAt: now })
      .onConflictDoNothing().returning({ id: dmMessages.id });
    if (!inserted.length) throw new AuthError(409, "dm_message_id_used");
    if (attachmentId) {
      const [linked] = await tx.update(dmAttachments).set({ messageId: input.id }).where(and(
        eq(dmAttachments.id, attachmentId), eq(dmAttachments.conversationId, id),
        eq(dmAttachments.uploaderId, viewer.id), isNull(dmAttachments.messageId),
        gt(dmAttachments.createdAt, linkable()),
      )).returning({ objectKey: dmAttachments.objectKey });
      if (!linked) throw new AuthError(409, "dm_attachment_unavailable");
      // The staged upload's pending deletion is cancelled once a message owns it.
      await tx.delete(mediaDeletions).where(eq(mediaDeletions.key, linked.objectKey));
    }
    await tx.update(dmConversations).set({ lastMessageAt: now }).where(eq(dmConversations.id, id));
    await tx.update(dmMembers).set({ hiddenAt: null }).where(and(eq(dmMembers.conversationId, id), isNull(dmMembers.leftAt)));
    for (const recipient of conversation.members) {
      if (recipient.userId === viewer.id || !ids.includes(recipient.userId)) continue;
      const pendingInvite = conversation.kind === "direct" ? conversation.inviteStatus === "pending" : recipient.status === "pending";
      await recordNotification(tx, {
        recipientId: recipient.userId, actorId: viewer.id, kind: pendingInvite ? "dm_invite" : "dm_message",
        conversationId: id, subject: input.id,
      }, { push: conversation.kind === "direct" ? !pendingInvite || !conversation.lastMessageAt : !pendingInvite });
    }
    for (const userId of conversation.ids) await publishDmChange(tx, userId, { type: "conversation", id, roster: false });
  });
  res.sendStatus(204);
});

router.put("/conversations/:id/messages/:messageId", async (req, res) => {
  const viewer = await requireUser(req);
  await limitUser("dm_message", viewer.id);
  const { id, messageId } = parseInput(messageParams, req.params);
  const input = parseInput(messageInput, req.body);
  if (input.id !== messageId) throw new AuthError(400, "invalid_dm_request");
  await readConversation(viewer.id, id);

  await db.transaction(async (tx) => {
    const conversation = await lockConversation(tx, viewer.id, id);
    const { devices } = await recipientDevices(tx, conversation, await lockAccounts(tx, conversation.ids), viewer.id);
    if (conversation.kind === "direct" && conversation.inviteStatus === "declined") throw new AuthError(403, "dm_blocked");
    const previous = await tx.query.dmMessages.findFirst({ where: and(eq(dmMessages.id, messageId), eq(dmMessages.conversationId, id)) });
    if (!previous || previous.deletedAt || previous.kind !== "user") throw new AuthError(404, "dm_message_not_found");
    if (previous.senderId !== viewer.id) throw new AuthError(403, "dm_message_owner_required");
    const sender = devices.find((device) => device.id === input.senderDeviceId && device.userId === viewer.id);
    requireActive(sender);
    if (!validSignature(sender.signingKey, messageProof(id, viewer.id, input), input.signature))
      throw new AuthError(403, "invalid_dm_signature");
    requireEnvelopes(input, devices);
    const { id: _id, attachmentId: _attachment, ...fields } = input;
    await tx.update(dmMessages).set({ ...fields, editedAt: new Date() }).where(eq(dmMessages.id, messageId));
    for (const userId of conversation.ids) await publishDmChange(tx, userId, { type: "conversation", id, roster: false, message: messageId });
  });
  res.sendStatus(204);
});

router.delete("/conversations/:id/messages/:messageId", async (req, res) => {
  const viewer = await requireUser(req);
  await limitUser("dm_message", viewer.id);
  const { id, messageId } = parseInput(messageParams, req.params);
  const conversation = await readConversation(viewer.id, id);
  const ids = conversation.ids;
  await db.transaction(async (tx) => {
    await lockAccounts(tx, ids);
    const existing = await tx.query.dmMessages.findFirst({ where: and(eq(dmMessages.id, messageId), eq(dmMessages.conversationId, id)) });
    if (!existing) throw new AuthError(404, "dm_message_not_found");
    if (existing.kind !== "user") throw new AuthError(403, "dm_message_owner_required");
    if (await eraseDmMessage(tx, id, messageId, ids, viewer.id)) return;
    if (existing.senderId !== viewer.id) throw new AuthError(403, "dm_message_owner_required");
  });
  res.sendStatus(204);
});

// Reactions and votes need an accepted chat and a live user message.
async function readInteraction(tx: Transaction, conversation: Loaded, viewerId: string, messageId: string) {
  availableRecipients(conversation, await lockAccounts(tx, conversation.ids), viewerId);
  if (inviteOf(conversation, viewerId).inviteStatus !== "accepted") throw new AuthError(409, "dm_invite_required");
  const message = await tx.query.dmMessages.findFirst({ where: and(eq(dmMessages.id, messageId), eq(dmMessages.conversationId, conversation.id)) });
  if (!message || message.deletedAt || message.kind !== "user") throw new AuthError(404, "dm_message_not_found");
}

router.put("/conversations/:id/messages/:messageId/reaction", async (req, res) => {
  const viewer = await requireUser(req);
  await limitUser("reaction", viewer.id);
  const { id, messageId } = parseInput(messageParams, req.params);
  const { emoji } = parseInput(z.strictObject({ emoji: z.string().max(64).nullable() }), req.body);
  if (emoji !== null && !validReaction(emoji)) throw new AuthError(400, "invalid_dm_reaction");
  const conversation = await readConversation(viewer.id, id);
  await db.transaction(async (tx) => {
    await readInteraction(tx, conversation, viewer.id, messageId);
    if (emoji === null) {
      await tx.delete(dmReactions).where(and(eq(dmReactions.messageId, messageId), eq(dmReactions.userId, viewer.id)));
    } else {
      await tx.insert(dmReactions).values({ messageId, userId: viewer.id, emoji })
        .onConflictDoUpdate({ target: [dmReactions.messageId, dmReactions.userId], set: { emoji, createdAt: new Date() } });
    }
    for (const userId of conversation.ids) await publishDmChange(tx, userId, { type: "conversation", id, roster: false, message: messageId });
  });
  res.sendStatus(204);
});

router.put("/conversations/:id/messages/:messageId/vote", async (req, res) => {
  const viewer = await requireUser(req);
  await limitUser("reaction", viewer.id);
  const { id, messageId } = parseInput(messageParams, req.params);
  const { option } = parseInput(z.strictObject({ option: z.number().int().min(0).max(9).nullable() }), req.body);
  const conversation = await readConversation(viewer.id, id);
  await db.transaction(async (tx) => {
    await readInteraction(tx, conversation, viewer.id, messageId);
    if (option === null) {
      await tx.delete(dmPollVotes).where(and(eq(dmPollVotes.messageId, messageId), eq(dmPollVotes.userId, viewer.id)));
    } else {
      await tx.insert(dmPollVotes).values({ messageId, userId: viewer.id, option })
        .onConflictDoUpdate({ target: [dmPollVotes.messageId, dmPollVotes.userId], set: { option, createdAt: new Date() } });
    }
    for (const userId of conversation.ids) await publishDmChange(tx, userId, { type: "conversation", id, roster: false, message: messageId });
  });
  res.sendStatus(204);
});

const previewQuery = z.strictObject({ url: z.url({ protocol: /^https$/ }).max(2048) });
const assetKey = z.string().regex(/^[0-9a-f]{64}$/);
const previewAssetHeaders = {
  "Cache-Control": "public, max-age=3600",
  "Cross-Origin-Resource-Policy": "same-origin",
  "X-Content-Type-Options": "nosniff",
};

router.get("/link-preview", async (req, res) => {
  await requireApprovedUser(req);
  const { url } = parseInput(previewQuery, req.query);
  res.json(await previewsForPost(url));
});

router.get("/link-preview-image", async (req, res) => {
  await requireApprovedUser(req);
  const { url, key } = parseInput(previewQuery.extend({ key: assetKey }), req.query);
  const image = await previewImageForPost(url, key);
  if (!image) {
    res.sendStatus(404);
    return;
  }
  res.set(previewAssetHeaders).type("image/webp").send(image);
});

router.get("/link-preview-icon", async (req, res) => {
  await requireApprovedUser(req);
  const { url, key } = parseInput(previewQuery.extend({ key: assetKey }), req.query);
  const icon = await previewIconForPost(url, key);
  if (!icon) {
    res.sendStatus(404);
    return;
  }
  res.set({
    ...previewAssetHeaders,
    "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox",
  }).type(icon.type).send(icon.body);
});

const unsent = () => new Date(Date.now() - 60 * 60_000);
// Staged objects are deleted an hour after upload unless linked; stop linking a little earlier.
const linkable = () => new Date(Date.now() - 50 * 60_000);

router.post("/conversations/:id/attachments", express.raw({ type: "application/octet-stream", limit: attachmentLimit }), async (req, res) => {
  const viewer = await requireUser(req);
  await limitUser("upload", viewer.id);
  const id = parseInput(identifier, req.params.id);
  const attachmentId = parseInput(identifier, req.get("x-dm-attachment-id"));
  await requireDeviceAccess(req, viewer.id, parseInput(identifier, req.query.device), attachmentId);
  const data = req.body;
  if (!Buffer.isBuffer(data) || data.length < 29) throw new AuthError(400, "invalid_dm_request");
  requireAvatarStorage();
  await readConversation(viewer.id, id);
  const admit = async (tx: Transaction) => {
    const current = await readConversation(viewer.id, id, tx);
    availableRecipients(current, await lockAccounts(tx, current.ids), viewer.id);
    const { invitedBy, inviteStatus } = inviteOf(current, viewer.id);
    if (inviteStatus === "declined") throw new AuthError(403, "dm_blocked");
    if (inviteStatus === "pending" && (current.kind === "group" || invitedBy !== viewer.id)) throw new AuthError(409, "dm_invite_required");
    await tx.delete(dmAttachments).where(and(isNull(dmAttachments.messageId), lt(dmAttachments.createdAt, unsent())));
    const [pendingCount] = await tx.select({ value: sql<number>`count(*)::int` }).from(dmAttachments)
      .where(and(eq(dmAttachments.uploaderId, viewer.id), isNull(dmAttachments.messageId)));
    if ((pendingCount?.value ?? 0) >= 10) throw new AuthError(429, "dm_attachment_limit");
  };
  // Check before spending an upload, then again when the row is written.
  await db.transaction(admit);
  // The server picks the object key, so a reused attachment id can never overwrite another file.
  const key = `dm-attachments/${randomUUID()}.bin`;
  await stageMediaUpload(key, data, "application/octet-stream");
  try {
    const stored = await db.transaction(async (tx) => {
      await admit(tx);
      return (await tx.insert(dmAttachments)
        .values({ id: attachmentId, conversationId: id, uploaderId: viewer.id, objectKey: key, size: data.length })
        .onConflictDoNothing().returning({ id: dmAttachments.id })).length > 0;
    });
    // A retried upload keeps the first copy.
    if (!stored) await discardStagedUpload(key);
  } catch (error) {
    await discardStagedUpload(key);
    throw error;
  }
  res.status(201).json({ id: attachmentId });
});

router.get("/conversations/:id/attachments/:attachmentId", async (req, res) => {
  const viewer = await requireApprovedUser(req);
  const { id, attachmentId } = parseInput(z.strictObject({ id: identifier, attachmentId: identifier }), req.params);
  await readConversation(viewer.id, id);
  const [file] = await db.select({ objectKey: dmAttachments.objectKey }).from(dmAttachments)
    .where(and(eq(dmAttachments.id, attachmentId), eq(dmAttachments.conversationId, id), isNotNull(dmAttachments.messageId)));
  if (!file) throw new AuthError(404, "dm_attachment_not_found");
  const body = Buffer.from(await getAvatar(file.objectKey));
  res.set({ "Cache-Control": "private, max-age=3600", "X-Content-Type-Options": "nosniff", "Content-Length": String(body.length) })
    .type("application/octet-stream").send(body);
});

export default router;
