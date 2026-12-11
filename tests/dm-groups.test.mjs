import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { config } from "dotenv";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";
import { WebSocket } from "ws";
import { makeDevice } from "./helpers/dm-device.mjs";

config({ path: new URL("../.env", import.meta.url), quiet: true });

test("group DMs manage roles, rosters, history and read receipts", async (t) => {
  const admin = new pg.Pool({ connectionString: process.env.DATABASE_URL });
  const database = "ysocial_dm_groups_test_" + randomUUID().replaceAll("-", "");
  const url = new URL(process.env.DATABASE_URL);
  url.pathname = "/" + database;
  let pool, server, stopEvents, transport;
  const sockets = [];
  try {
    await admin.query("CREATE DATABASE " + database);
    process.env.DATABASE_URL = url.href;
    process.env.NODE_ENV = "test";
    const { db, pool: appPool } = await import("../src/db/index.ts");
    pool = appPool;
    const { app } = await import("../src/app.ts");
    const { env } = await import("../src/config.ts");
    const { hash } = await import("../src/auth/secrets.ts");
    const { startLiveEvents } = await import("../src/live-events.ts");
    const { attachDmSocket } = await import("../src/dm-socket.ts");
    await migrate(db, { migrationsFolder: fileURLToPath(new URL("../drizzle", import.meta.url)) });
    server = app.listen(0, "127.0.0.1");
    await once(server, "listening");
    const base = "http://127.0.0.1:" + server.address().port;
    transport = attachDmSocket(server);
    const listening = Promise.withResolvers();
    stopEvents = startLiveEvents({
      ...transport,
      setListening(ready) {
        transport.setListening(ready);
        if (ready) listening.resolve();
      },
    });
    await listening.promise;

    async function account(handle) {
      const { rows: [user] } = await pool.query(
        "INSERT INTO users (handle, display_name, approved_at) VALUES ($1, $1, now()) RETURNING id", [handle],
      );
      const { rows: [identity] } = await pool.query(
        "INSERT INTO auth_identities (issuer, subject, user_id) VALUES ('https://test.invalid', $1, $2) RETURNING id", [handle, user.id],
      );
      const token = randomUUID();
      await pool.query(
        "INSERT INTO auth_sessions (token_hash, identity_id, encrypted_tokens, refresh_after, expires_at) VALUES ($1, $2, 'unused', now() + interval '1 day', now() + interval '2 days')",
        [hash(token), identity.id],
      );
      return { ...user, handle, token, device: makeDevice(user.id) };
    }

    async function request(user, path, { method = "GET", body, binding, signed = false, status = 200 } = {}) {
      const text = body === undefined ? undefined : JSON.stringify(body);
      const response = await fetch(base + path, {
        method,
        headers: {
          Cookie: "session=" + user.token, Origin: env.APP_ORIGIN, "Content-Type": "application/json",
          ...(signed || binding !== undefined ? user.device.access(method, path, binding ?? text) : {}),
        },
        body: text,
      });
      assert.equal(response.status, status, method + " " + path + " " + await response.clone().text());
      return status === 200 ? response.json() : undefined;
    }

    const users = await Promise.all(Array.from({ length: 11 }, (_, index) => account("grp_user_" + index)));
    const [owner, bob, carol, dave, ...rest] = users;
    for (const user of users) {
      await request(user, "/api/dms/devices", { method: "POST", body: user.device.registration, status: 204 });
    }
    const signedBody = (user, body) => ({ ...body, deviceId: user.device.id });
    const query = (user) => "?device=" + user.device.id;
    const inbox = async (user) => (await request(user, "/api/dms/conversations" + query(user), { signed: true, binding: "" })).conversations;
    const messages = async (user, id) => (await request(user, `/api/dms/conversations/${id}/messages` + query(user), { binding: "" })).messages;
    const context = (user, id, status = 200) => request(user, `/api/dms/conversations/${id}` + query(user), { binding: "", status });
    const send = (user, id, recipients, status = 204) => request(user, `/api/dms/conversations/${id}/messages`, {
      method: "POST", body: user.device.message(id, recipients.map(({ device }) => device)), status,
    });

    const { id } = await request(owner, "/api/dms/conversations", {
      method: "POST", signed: true, body: signedBody(owner, { handles: [bob.handle, carol.handle], name: "Crew" }),
    });
    const path = `/api/dms/conversations/${id}`;
    const respond = (user, response, status = 204) => request(user, path + "/invite", {
      method: "POST", binding: response, body: { deviceId: user.device.id, response }, status,
    });

    await t.test("a new group is a pending request for invitees and starts with a system message", async () => {
      const [row] = await inbox(bob);
      assert.equal(row.id, id);
      assert.equal(row.kind, "group");
      assert.equal(row.name, "Crew");
      assert.equal(row.role, "member");
      assert.equal(row.inviteStatus, "pending");
      assert.equal(row.invitedBy, owner.id);
      assert.equal(row.peer, null);
      assert.deepEqual(row.members.map(({ id }) => id).sort(), [owner.id, bob.id, carol.id].sort());
      assert.equal((await request(bob, "/api/dms/unread")).requests, 1);
      const [created] = await messages(bob, id);
      assert.equal(created.kind, "system");
      assert.deepEqual(created.system, { type: "created", actorId: owner.id, targetIds: [bob.id, carol.id], name: "Crew" });
      await send(bob, id, [owner, bob, carol], 409);
      await respond(bob, "accepted");
      await respond(carol, "accepted");
      assert.equal((await inbox(bob))[0].inviteStatus, "accepted");
    });

    await t.test("messages must be encrypted for every member's devices", async () => {
      await send(owner, id, [owner, bob], 409);
      await send(owner, id, [owner, bob, carol]);
      const latest = (await messages(carol, id)).at(-1);
      assert.equal(latest.kind, "user");
      assert.equal(latest.senderId, owner.id);
      assert.ok(latest.envelope);
    });

    await t.test("a full group's envelopes fit the request size limit", async () => {
      const message = owner.device.message(id, Array.from({ length: 80 }, () => ({ id: randomUUID() })));
      assert.ok(Buffer.byteLength(JSON.stringify(message)) > 16 * 1024);
      await request(owner, path + "/messages", { method: "POST", body: message, status: 409 });
    });

    await t.test("typing reaches every other accepted member", async () => {
      const open = (user) => {
        const socket = new WebSocket(base.replace("http", "ws") + "/api/dms/live", {
          headers: { Cookie: "session=" + user.token, Origin: env.APP_ORIGIN },
        });
        const frames = [];
        socket.on("message", (data) => frames.push(JSON.parse(data.toString())));
        sockets.push(socket);
        return { socket, frames };
      };
      const [typist, carolLive, ownerLive] = [open(bob), open(carol), open(owner)];
      await Promise.all([typist, carolLive, ownerLive].map(({ frames }) => waitFor(() => frames.some(({ type }) => type === "ready"))));
      typist.socket.send(JSON.stringify({ type: "typing", id }));
      for (const { frames } of [carolLive, ownerLive]) {
        await waitFor(() => frames.some((frame) => frame.type === "typing" && frame.id === id && frame.userId === bob.id));
      }
    });

    await t.test("owners can make other owners, and owners can't remove each other", async () => {
      const rename = (user, name, status = 204) => request(user, path, { method: "PUT", body: signedBody(user, { name }), signed: true, status });
      const setRole = (user, target, role, status = 204) => request(user, `${path}/members/${target.id}/role`, {
        method: "PUT", body: signedBody(user, { role }), signed: true, status,
      });
      await rename(bob, "Bob's crew", 403);
      await setRole(bob, carol, "owner", 403);
      await setRole(owner, bob, "admin", 400);
      await setRole(owner, bob, "owner");
      await rename(bob, "Bob's crew");
      assert.equal((await context(owner, id)).name, "Bob's crew");
      assert.deepEqual((await messages(owner, id)).filter(({ kind }) => kind === "system").map(({ system }) => system.type),
        ["created", "promoted", "renamed"]);
      await request(bob, `${path}/members/${owner.id}`, { method: "DELETE", body: signedBody(bob, {}), signed: true, status: 403 });
      await request(owner, `${path}/members/${bob.id}`, { method: "DELETE", body: signedBody(owner, {}), signed: true, status: 403 });
    });

    await t.test("removed members lose access and new members don't see earlier messages", async () => {
      await request(bob, `${path}/members/${carol.id}`, { method: "DELETE", body: signedBody(bob, {}), signed: true, status: 204 });
      await context(carol, id, 404);
      // Carol's name and keys stay available so her earlier messages still open for everyone else.
      const after = await context(bob, id);
      assert.deepEqual(after.former.map(({ id }) => id), [carol.id]);
      assert.ok(after.devices.some(({ id }) => id === carol.device.id));
      await send(owner, id, [owner, bob, carol], 409);
      await request(bob, `${path}/members`, { method: "POST", body: signedBody(bob, { handles: [dave.handle] }), signed: true, status: 204 });
      const seen = await messages(dave, id);
      assert.deepEqual(seen.map(({ kind, system }) => [kind, system?.type]), [["system", "added"]]);
      await send(owner, id, [owner, bob, dave]);
      assert.equal((await messages(dave, id)).length, 2);
    });

    await t.test("a member who accepts gets the earlier history once another member's device shares it", async () => {
      const { envelopeBinding } = await import("../src/dm-protocol.ts");
      const backfill = `${path}/devices/${dave.device.id}/backfill?device=${bob.device.id}`;
      await request(bob, backfill, { binding: "", status: 404 });
      await respond(dave, "accepted");
      const before = (await messages(dave, id)).filter(({ kind }) => kind === "user").length;
      const page = await request(bob, backfill, { binding: "" });
      assert.ok(page.messages.length > 0);
      const items = page.messages.map(({ id: messageId }) => ({ messageId, envelope: randomBytes(256).toString("base64") }));
      const upload = (user, target, batch = items) => request(user, `${path}/devices/${target.device.id}/envelopes`, {
        method: "POST", binding: envelopeBinding(batch), body: { deviceId: user.device.id, items: batch }, status: 200,
      });
      assert.equal((await upload(bob, dave)).stored, items.length);
      assert.equal((await upload(bob, dave)).stored, 0);
      assert.equal((await messages(dave, id)).filter(({ kind }) => kind === "user").length, before + items.length);
      assert.equal((await request(bob, backfill, { binding: "" })).messages.length, 0);
      await request(bob, `${path}/devices/${owner.device.id}/backfill?device=${bob.device.id}`, { binding: "", status: 200 });
      await request(owner, `${path}/devices/${owner.device.id}/backfill?device=${owner.device.id}`, { binding: "", status: 404 });
      await request(carol, `${path}/devices/${dave.device.id}/backfill?device=${carol.device.id}`, { binding: "", status: 404 });
    });

    await t.test("groups are capped at ten members", async () => {
      const addAll = (handles, status) => request(owner, `${path}/members`, {
        method: "POST", body: signedBody(owner, { handles }), signed: true, status,
      });
      await addAll(rest.map(({ handle }) => handle), 204);
      assert.equal((await context(owner, id)).members.length, 10);
      // Carol was removed earlier, so she is outside the full group.
      await addAll([carol.handle], 409);
    });

    await t.test("read receipts are visible to the sender and reciprocal when opted out", async () => {
      await respond(dave, "accepted");
      const recipients = (await context(owner, id)).members.map(({ id }) => users.find((user) => user.id === id));
      const message = owner.device.message(id, recipients.map(({ device }) => device));
      await request(owner, path + "/messages", { method: "POST", body: message, status: 204 });
      await request(dave, path + "/read", {
        method: "PUT", binding: JSON.stringify([message.id]), body: { deviceId: dave.device.id, messageIds: [message.id] }, status: 204,
      });
      const readers = async () => (await messages(owner, id)).find(({ id }) => id === message.id).readBy.map(({ userId }) => userId);
      assert.deepEqual(await readers(), [dave.id]);
      const setReceipts = (user, enabled) => request(user, "/api/dms/preferences/read-receipts", { method: "PUT", body: { enabled }, status: 204 });
      await setReceipts(dave, false);
      assert.deepEqual(await readers(), []);
      await setReceipts(dave, true);
      await setReceipts(owner, false);
      assert.deepEqual(await readers(), []);
      await setReceipts(owner, true);
      assert.deepEqual(await readers(), [dave.id]);
    });

    await t.test("direct chats get read receipts too", async () => {
      const direct = await request(owner, "/api/dms/conversations", {
        method: "POST", binding: carol.handle, body: { handle: carol.handle, deviceId: owner.device.id },
      });
      const recipient = carol;
      const message = owner.device.message(direct.id, [owner.device, recipient.device]);
      await request(owner, `/api/dms/conversations/${direct.id}/messages`, { method: "POST", body: message, status: 204 });
      await request(recipient, `/api/dms/conversations/${direct.id}/read`, {
        method: "PUT", binding: JSON.stringify([message.id]), body: { deviceId: recipient.device.id, messageIds: [message.id] }, status: 204,
      });
      const [seen] = await messages(owner, direct.id);
      assert.deepEqual(seen.readBy.map(({ userId }) => userId), [recipient.id]);
    });

    await t.test("the group keeps its other owners, and only the last owner leaving draws a new one", async () => {
      await request(owner, path + "/leave", { method: "POST", body: signedBody(owner, {}), signed: true, status: 204 });
      await context(owner, id, 404);
      let { members } = await context(bob, id);
      assert.deepEqual(members.filter(({ role }) => role === "owner").map(({ id }) => id), [bob.id]);
      assert.equal(members.length, 9);
      assert.equal((await messages(bob, id)).at(-1).system.type, "left");
      await request(bob, path + "/leave", { method: "POST", body: signedBody(bob, {}), signed: true, status: 204 });
      ({ members } = await context(dave, id));
      // Dave is the only one left who has accepted; the invitees still pending can't inherit.
      assert.deepEqual(members.filter(({ role }) => role === "owner").map(({ id }) => id), [dave.id]);
    });
  } finally {
    for (const socket of sockets) socket.terminate();
    stopEvents?.();
    transport?.stop();
    if (server) await new Promise((resolve) => server.close(resolve));
    await pool?.end();
    await admin.query("DROP DATABASE IF EXISTS " + database + " WITH (FORCE)");
    await admin.end();
  }
});

async function waitFor(check, timeout = 5000) {
  const started = Date.now();
  while (!check()) {
    if (Date.now() - started > timeout) throw new Error("Timed out waiting for condition");
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

