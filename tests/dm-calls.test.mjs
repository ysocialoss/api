import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { once } from "node:events";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { config } from "dotenv";
import pg from "pg";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { makeDevice } from "./helpers/dm-device.mjs";

config({ path: new URL("../.env", import.meta.url), quiet: true });

function fakeLiveKit() {
  const rooms = new Map();
  const calls = [];
  const server = createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    const input = body ? JSON.parse(body) : {};
    const method = req.url.split("/").pop();
    calls.push({ method, input });
    res.setHeader("Content-Type", "application/json");
    if (method === "ListParticipants") {
      const people = rooms.get(input.room);
      if (!people) {
        res.statusCode = 404;
        res.end(JSON.stringify({ code: "not_found", msg: "room not found" }));
        return;
      }
      res.end(JSON.stringify({ participants: [...people].map((identity) => ({ identity })) }));
      return;
    }
    if (method === "DeleteRoom") rooms.delete(input.room);
    if (method === "RemoveParticipant") rooms.get(input.room)?.delete(input.identity);
    res.end("{}");
  });
  return { server, rooms, calls };
}

test("dm calls: ringing, joining, declining and ending", async () => {
  const livekit = fakeLiveKit();
  livekit.server.listen(0, "127.0.0.1");
  await once(livekit.server, "listening");
  const admin = new pg.Pool({ connectionString: process.env.DATABASE_URL });
  const name = `ysocial_dm_calls_test_${randomUUID().replaceAll("-", "")}`;
  const url = new URL(process.env.DATABASE_URL);
  url.pathname = `/${name}`;
  let pool, server;
  try {
    await admin.query(`CREATE DATABASE ${name}`);
    Object.assign(process.env, {
      DATABASE_URL: url.href,
      NODE_ENV: "test",
      LIVEKIT_URL: `ws://127.0.0.1:${livekit.server.address().port}`,
      LIVEKIT_API_URL: "",
      LIVEKIT_API_KEY: "testkey",
      LIVEKIT_API_SECRET: "test-secret-test-secret-test-secret-42",
      ADMIN_ORIGIN: "http://localhost:3200",
    });
    const { app } = await import("../src/app.ts");
    const database = await import("../src/db/index.ts");
    pool = database.pool;
    await migrate(database.db, {
      migrationsFolder: fileURLToPath(new URL("../drizzle", import.meta.url)),
    });
    const { env } = await import("../src/config.ts");
    const { hash } = await import("../src/auth/secrets.ts");
    const { endDmCall, scheduleDmCallSync } = await import("../src/dm-calls.ts");
    async function account(handle) {
      const { rows: [user] } = await pool.query(
        "INSERT INTO users (handle, display_name, approved_at) VALUES ($1, $1, now()) RETURNING id, handle",
        [handle],
      );
      const { rows: [identity] } = await pool.query(
        "INSERT INTO auth_identities (issuer, subject, user_id) VALUES ('https://test.invalid', $1, $2) RETURNING id",
        [handle, user.id],
      );
      const token = randomUUID();
      await pool.query(
        "INSERT INTO auth_sessions (token_hash, identity_id, encrypted_tokens, refresh_after, expires_at) VALUES ($1, $2, 'unused', now() + interval '1 day', now() + interval '2 days')",
        [hash(token), identity.id],
      );
      return { ...user, token };
    }
    const [one, two, three, outsider] = [await account("call_one"), await account("call_two"), await account("call_three"), await account("call_out")];
    const [first, second] = [one, two].sort((a, b) => (a.id < b.id ? -1 : 1));
    const { rows: [direct] } = await pool.query(
      "INSERT INTO dm_conversations (kind, first_user_id, second_user_id) VALUES ('direct', $1, $2) RETURNING id",
      [first.id, second.id],
    );
    for (const user of [one, two])
      await pool.query("INSERT INTO dm_members (conversation_id, user_id) VALUES ($1, $2)", [direct.id, user.id]);
    const { rows: [group] } = await pool.query("INSERT INTO dm_conversations (kind, name) VALUES ('group', 'crew') RETURNING id");
    for (const user of [one, two, three])
      await pool.query("INSERT INTO dm_members (conversation_id, user_id) VALUES ($1, $2)", [group.id, user.id]);

    server = app.listen(0, "127.0.0.1");
    await once(server, "listening");
    const base = `http://127.0.0.1:${server.address().port}`;
    const request = (path, { user, method = "GET", body } = {}) =>
      fetch(base + path, {
        method,
        headers: {
          ...(method === "GET" ? {} : { Origin: env.APP_ORIGIN }),
          ...(user ? { Cookie: `session=${user.token}` } : {}),
          "Content-Type": "application/json",
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    async function expect(path, options, status = 200) {
      const response = await request(path, options);
      assert.equal(response.status, status, `${options?.method ?? "GET"} ${path}: ${await response.clone().text()}`);
      return status === 204 ? null : response.json();
    }
    const call = (user, conversation, start = true, status = 200) =>
      expect(`/api/dms/conversations/${conversation}/call`, { user, method: "POST", body: { start } }, status);
    const state = async (user, conversation) =>
      (await expect(`/api/dms/conversations/${conversation}/call`, { user })).call;
    const callNotifications = async (user) =>
      (await pool.query("SELECT * FROM notifications WHERE kind = 'dm_call' AND recipient_id = $1", [user.id])).rowCount;

    await call(outsider, direct.id, true, 404);
    await call(one, group.id, false, 410);
    await expect(`/api/dms/conversations/${direct.id}/call`, { user: one, method: "POST", body: { start: "yes" } }, 400);

    const started = await call(one, direct.id);
    assert.ok(started.token && started.callId);
    assert.equal((await pool.query("SELECT count(*)::int AS n FROM dm_calls WHERE ended_at IS NULL")).rows[0].n, 1);
    const ringing = await state(two, direct.id);
    assert.equal(ringing.startedBy, one.id);
    assert.ok(ringing.myRingMs > 20_000 && ringing.myRingMs <= 30_000);
    assert.equal(await callNotifications(two), 1);
    assert.equal(await callNotifications(one), 0);
    assert.deepEqual((await state(one, direct.id)).ringing.map(({ user }) => user.id), [two.id]);
    assert.equal((await expect("/api/dms/calls", { user: two })).calls.length, 1);
    assert.equal((await expect("/api/dms/calls", { user: outsider })).calls.length, 0);
    await expect("/api/notifications?unread=true&extendedKinds=true&voiceChats=true&includeDms=true", { user: two });
    const inbox = await expect("/api/notifications?extendedKinds=true&voiceChats=true&includeDms=true", { user: two });
    assert.ok(!inbox.notifications.some((item) => item.kind === "dm_call"));

    await call(two, direct.id, true);
    assert.equal(await callNotifications(two), 0);
    assert.equal((await state(two, direct.id)).myRingMs, null);
    assert.equal((await pool.query("SELECT count(*)::int AS n FROM dm_calls WHERE ended_at IS NULL")).rows[0].n, 1);

    livekit.rooms.set(`dm-${direct.id}`, new Set([one.id, two.id]));
    scheduleDmCallSync(direct.id);
    await new Promise((resolve) => setTimeout(resolve, 1200));
    assert.equal((await pool.query("SELECT participant_count FROM dm_calls WHERE ended_at IS NULL")).rows[0].participant_count, 2);
    assert.deepEqual((await state(one, direct.id)).participants.map(({ id }) => id).sort(), [one.id, two.id].sort());
    await expect(`/api/dms/conversations/${direct.id}/call/deafen`, { user: two, method: "POST", body: { deafened: true } }, 204);
    assert.ok(livekit.calls.some(({ method, input }) => method === "UpdateParticipant" && input.identity === two.id));
    await expect(`/api/dms/conversations/${direct.id}/call/deafen`, { user: three, method: "POST", body: { deafened: true } }, 404);
    const watching = (user, list, status = 204) =>
      expect(`/api/dms/conversations/${direct.id}/call/watching`, { user, method: "POST", body: { watching: list } }, status);
    await watching(two, [one.id, two.id, three.id]);
    const update = livekit.calls.filter(({ method }) => method === "UpdateParticipant").at(-1).input;
    assert.equal(update.identity, two.id);
    assert.deepEqual(update.attributes, { watching: one.id });
    await watching(two, ["nope"], 400);
    await watching(three, [one.id], 404);
    livekit.rooms.set(`dm-${direct.id}`, new Set([one.id]));
    await watching(two, [one.id], 409);
    livekit.rooms.set(`dm-${direct.id}`, new Set([one.id, two.id]));

    await endDmCall(started.callId, direct.id);
    assert.equal(await state(one, direct.id), null);
    assert.equal(livekit.rooms.has(`dm-${direct.id}`), false);

    await call(one, group.id);
    assert.deepEqual((await state(one, group.id)).ringing.map(({ user }) => user.id).sort(), [two.id, three.id].sort());
    assert.equal(await callNotifications(two), 1);
    assert.equal(await callNotifications(three), 1);
    await expect(`/api/dms/conversations/${group.id}/call/decline`, { user: two, method: "POST" }, 204);
    assert.equal(await callNotifications(two), 0);
    assert.equal((await state(two, group.id)).myRingMs, null);
    assert.deepEqual((await state(one, group.id)).ringing.map(({ user }) => user.id), [three.id]);
    await call(three, group.id, false);
    assert.equal((await state(one, group.id)).ringing.length, 0);
    await expect(`/api/dms/conversations/${group.id}/call/decline`, { user: outsider, method: "POST" }, 404);

    livekit.rooms.set(`dm-${group.id}`, new Set([one.id]));
    scheduleDmCallSync(group.id, true);
    await new Promise((resolve) => setTimeout(resolve, 900));
    assert.notEqual(await state(one, group.id), null);
    livekit.rooms.set(`dm-${group.id}`, new Set());
    scheduleDmCallSync(group.id, true);
    await new Promise((resolve) => setTimeout(resolve, 900));
    assert.notEqual(await state(one, group.id), null, "someone who just joined keeps the call open");
    await pool.query("UPDATE dm_calls SET last_join_at = now() - interval '5 seconds' WHERE conversation_id = $1 AND ended_at IS NULL", [group.id]);
    await expect(`/api/dms/conversations/${group.id}/call/left`, { user: outsider, method: "POST" }, 404);
    await expect(`/api/dms/conversations/${group.id}/call/left`, { user: one, method: "POST" }, 204);
    await new Promise((resolve) => setTimeout(resolve, 600));
    assert.equal(await state(one, group.id), null, "the call ends as soon as the last person has left");
    assert.equal((await pool.query("SELECT count(*)::int AS n FROM dm_calls WHERE ended_at IS NULL")).rows[0].n, 0);

    const events = (await pool.query("SELECT system FROM dm_messages WHERE conversation_id = $1 AND kind = 'system' ORDER BY sequence", [group.id])).rows.map((row) => row.system);
    assert.deepEqual(events.map(({ type, actorId }) => [type, actorId]), [["call", one.id]]);
    const joined = await pool.query("SELECT user_id FROM dm_call_participants WHERE call_id = $1", [events[0].callId]);
    assert.deepEqual(joined.rows.map((row) => row.user_id).sort(), [one.id, three.id].sort());
    const device = makeDevice(two.id);
    const signed = (method, path, body) => fetch(base + path, {
      method,
      headers: { Origin: env.APP_ORIGIN, Cookie: `session=${two.token}`, "Content-Type": "application/json", ...(body === undefined ? device.access(method, path) : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    assert.equal((await signed("POST", "/api/dms/devices", device.registration)).status, 204);
    const listed = await (await signed("GET", `/api/dms/conversations/${group.id}/messages?device=${device.id}`)).json();
    const [shown] = listed.messages.filter(({ system }) => system?.type === "call");
    assert.equal(shown.call.joinedIds.length, 2);
    assert.ok(shown.call.endedAt);
    assert.ok(Date.parse(shown.call.endedAt) >= Date.parse(shown.call.startedAt));

    await expect(`/api/dms/conversations/${group.id}/mute`, { user: three, method: "PUT", body: { muted: true } }, 204);
    await expect(`/api/dms/conversations/${group.id}/mute`, { user: outsider, method: "PUT", body: { muted: true } }, 404);
    assert.deepEqual((await expect("/api/dms/muted", { user: three })).ids, [group.id]);
    assert.equal((await expect("/api/dms/muted", { user: one })).ids.length, 0);
    await call(one, group.id);
    assert.deepEqual((await state(one, group.id)).ringing.map(({ user }) => user.id), [two.id]);
    assert.equal((await state(three, group.id)).myRingMs, null);
    assert.equal(await callNotifications(three), 0);
    await expect(`/api/dms/conversations/${group.id}/mute`, { user: three, method: "PUT", body: { muted: false } }, 204);
    assert.equal((await expect("/api/dms/muted", { user: three })).ids.length, 0);
    const openAgain = (await pool.query("SELECT id FROM dm_calls WHERE ended_at IS NULL")).rows[0].id;
    await endDmCall(openAgain, group.id);

    await pool.query("INSERT INTO user_blocks (blocker_id, blocked_id) VALUES ($1, $2)", [two.id, one.id]);
    await call(one, direct.id, true, 403);
    await pool.query("DELETE FROM user_blocks");

    await pool.query("UPDATE users SET dm_opted_out = true WHERE id = $1", [two.id]);
    await call(one, direct.id, true, 403);
    await pool.query("UPDATE users SET dm_opted_out = false WHERE id = $1", [two.id]);
  } finally {
    server?.close();
    livekit.server.close();
    await pool?.end().catch(() => undefined);
    await admin.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`).catch(() => undefined);
    await admin.end();
  }
});
