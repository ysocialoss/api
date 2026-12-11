import { Router } from "express";
import { eq, sql } from "drizzle-orm";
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

const SEEN_WINDOW_SECONDS = 150;
const MAX_LOOKUPS = 100;

router.post("/seen", async (req, res) => {
  const user = await requireUser(req);
  const input = z.strictObject({ away: z.boolean() }).safeParse(req.body);
  if (!input.success) throw new AuthError(400, "invalid_presence");
  await db.update(users).set({ presenceSeenAt: new Date(), presenceAway: input.data.away }).where(eq(users.id, user.id));
  res.sendStatus(204);
});

router.get("/users", async (req, res) => {
  const viewer = await requireApprovedUser(req);
  const ids = z.array(z.uuid()).max(MAX_LOOKUPS).safeParse(String(req.query.ids ?? "").split(",").filter(Boolean));
  if (!ids.success) throw new AuthError(400, "invalid_presence");
  const scope = z.enum(["chat"]).optional().safeParse(req.query.scope);
  if (!scope.success) throw new AuthError(400, "invalid_presence");
  const inChat = scope.data === "chat";
  if (!ids.data.length) return void res.json({ statuses: {} });
  const rows = await db.execute<{ id: string; status: string }>(sql`
    select u.id, case
      when u.presence_seen_at is null or u.presence_seen_at < now() - make_interval(secs => ${SEEN_WINDOW_SECONDS}) then 'offline'
      when exists (
        select 1 from user_blocks b
        where (b.blocker_id = u.id and b.blocked_id = ${viewer.id}::uuid) or (b.blocker_id = ${viewer.id}::uuid and b.blocked_id = u.id)
      ) then 'offline'
      when u.presence_status <> 'online' then u.presence_status
      when u.presence_away then 'idle'
      else 'online' end as status
    from users u
    where u.id in (${sql.join(ids.data.map((id) => sql`${id}::uuid`), sql`, `)}) and u.approved_at is not null and u.banned_at is null
      and (
        u.id = ${viewer.id}::uuid
        or (
          exists (select 1 from user_follows f where f.follower_id = ${viewer.id}::uuid and f.following_id = u.id)
          and exists (select 1 from user_follows f where f.follower_id = u.id and f.following_id = ${viewer.id}::uuid)
        )
        or (${inChat} and exists (
          select 1 from dm_members a
          join dm_members b on b.conversation_id = a.conversation_id
          join dm_conversations c on c.id = a.conversation_id
          where a.user_id = ${viewer.id}::uuid and b.user_id = u.id
            and a.left_at is null and b.left_at is null and a.status = 'accepted' and b.status = 'accepted'
            and (c.kind = 'group' or c.invite_status = 'accepted')
        ))
      )`);
  res.json({ statuses: Object.fromEntries(rows.rows.map((row) => [row.id, row.status])) });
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
