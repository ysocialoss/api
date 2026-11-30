import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { config } from "dotenv";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";
import { makeDevice } from "./helpers/dm-device.mjs";

config({ path: new URL("../.env", import.meta.url), quiet: true });

test("an approved device receives envelopes for history another device can read", async () => {
  const admin = new pg.Pool({ connectionString: process.env.DATABASE_URL });
  const name = `ysocial_dm_backfill_${randomUUID().replaceAll("-", "")}`;
  const url = new URL(process.env.DATABASE_URL);
  url.pathname = `/${name}`;
  let database;
  let server;
  try {
    await admin.query(`CREATE DATABASE ${name}`);
    Object.assign(process.env, { DATABASE_URL: url.href, NODE_ENV: "test" });
    database = await import("../src/db/index.ts");
    const { app } = await import("../src/app.ts");
    const { env } = await import("../src/config.ts");
    const { hash } = await import("../src/auth/secrets.ts");
    const { envelopeBinding } = await import("../src/dm-protocol.ts");
    await migrate(database.db, { migrationsFolder: fileURLToPath(new URL("../drizzle", import.meta.url)) });
    server = app.listen(0, "127.0.0.1");
    await once(server, "listening");
    const base = `http://127.0.0.1:${server.address().port}`;
    const query = (text, values) => database.pool.query(text, values);

    async function account(handle) {
      const { rows: [user] } = await query(
        "INSERT INTO users (handle, display_name, approved_at) VALUES ($1, $1, now()) RETURNING id", [handle],
      );
      const { rows: [identity] } = await query(
        "INSERT INTO auth_identities (issuer, subject, user_id) VALUES ('https://test.invalid', $1, $2) RETURNING id",
        [handle, user.id],
      );
      const token = randomUUID();
      await query(
        "INSERT INTO auth_sessions (token_hash, identity_id, encrypted_tokens, refresh_after, expires_at) VALUES ($1, $2, 'unused', now() + interval '1 day', now() + interval '2 days')",
        [hash(token), identity.id],
      );
      return { id: user.id, token, first: makeDevice(user.id), second: makeDevice(user.id) };
    }
    async function call(user, path, { method = "GET", body, device, binding, status } = {}) {
      const response = await fetch(base + path, {
        method,
        headers: {
          Cookie: `session=${user.token}`, Origin: env.APP_ORIGIN, "Content-Type": "application/json",
          ...device?.access(method, path, binding),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      if (status !== undefined) assert.equal(response.status, status, `${method} ${path} ${await response.clone().text()}`);
      return response;
    }

    const alice = await account("backfill_alice");
    const bob = await account("backfill_bob");
    const [firstUser, secondUser] = [alice.id, bob.id].sort();
    const { rows: [conversation] } = await query(
      "INSERT INTO dm_conversations (first_user_id, second_user_id) VALUES ($1, $2) RETURNING id", [firstUser, secondUser],
    );
    await query("INSERT INTO dm_members (conversation_id, user_id) VALUES ($1, $2), ($1, $3)", [conversation.id, alice.id, bob.id]);

    const aliceFirst = alice.first;
    const aliceSecond = alice.second;
    await call(alice, "/api/dms/devices", { method: "POST", body: aliceFirst.registration, status: 204 });
    await call(alice, "/api/dms/devices", { method: "POST", body: aliceSecond.registration, status: 204 });

    const envelope = () => randomBytes(256).toString("base64");
    const messages = [];
    async function insert(envelopes, { deleted = false, kind = "user" } = {}) {
      const id = randomUUID();
      const { rows: [row] } = await query(
        `INSERT INTO dm_messages (id, conversation_id, sender_id, sender_device_id, version, iv, ciphertext, signature, envelopes, deleted_at, kind, system)
         VALUES ($1, $2, $3, $4, 1, 'iv', 'ct', 'sig', $5, $6, $7, $8) RETURNING sequence::text`,
        [id, conversation.id, bob.id, randomUUID(), JSON.stringify(envelopes), deleted ? new Date() : null, kind,
          kind === "system" ? JSON.stringify({ type: "created", actorId: bob.id }) : null],
      );
      messages.push({ id, sequence: row.sequence });
      return id;
    }
    const old1 = await insert({ [aliceFirst.id]: envelope() });
    const old2 = await insert({ [aliceFirst.id]: envelope() });
    const old3 = await insert({ [aliceFirst.id]: envelope() });
    const known = await insert({ [aliceFirst.id]: envelope(), [aliceSecond.id]: "existing" });
    await insert({ [aliceFirst.id]: envelope() }, { deleted: true });
    await insert({ [bob.first?.id ?? randomUUID()]: envelope() });
    await insert({}, { kind: "system" });

    const backfillPath = (actor, target, after) =>
      `/api/dms/devices/${target.id}/backfill?device=${actor.id}${after ? `&after=${after}` : ""}`;

    const pending = await call(alice, backfillPath(aliceFirst, aliceSecond), { device: aliceFirst });
    assert.equal(pending.status, 403);
    assert.equal((await pending.json()).error, "dm_device_unverified");

    await call(alice, `/api/dms/devices/${aliceSecond.id}/approve`, {
      method: "POST", body: aliceFirst.approval(aliceSecond, alice.id), status: 204,
    });

    const page = await (await call(alice, backfillPath(aliceFirst, aliceSecond), { device: aliceFirst, status: 200 })).json();
    assert.deepEqual(page.messages.map((message) => message.id), [old1, old2, old3]);
    assert.equal(page.more, false);
    assert.equal(page.messages[0].senderId, bob.id);
    assert.equal(page.messages[0].conversationId, conversation.id);
    assert.ok(page.messages[0].envelope);

    const afterFirst = await (await call(alice, backfillPath(aliceFirst, aliceSecond, page.messages[0].sequence), { device: aliceFirst, status: 200 })).json();
    assert.deepEqual(afterFirst.messages.map((message) => message.id), [old2, old3]);

    const upload = (items, { actor = aliceFirst, target = aliceSecond, binding = envelopeBinding(items), user = alice } = {}) =>
      call(user, `/api/dms/devices/${target.id}/envelopes`, {
        method: "POST", device: actor, binding, body: { deviceId: actor.id, items },
      });
    const items = [old1, old2].map((messageId) => ({ messageId, envelope: envelope() }));

    assert.equal((await upload(items, { binding: "wrong" })).status, 403);
    assert.equal((await upload(items, { actor: aliceSecond, target: aliceFirst })).status, 200);
    const stored = await (await upload(items, { target: aliceSecond })).json();
    assert.equal(stored.stored, 2);
    assert.equal((await (await upload(items)).json()).stored, 0);

    const { rows: [row] } = await query("SELECT envelopes ->> $2 AS value FROM dm_messages WHERE id = $1", [old1, aliceSecond.id]);
    assert.equal(row.value, items[0].envelope);

    const overwrite = [{ messageId: known, envelope: envelope() }];
    assert.equal((await (await upload(overwrite)).json()).stored, 0);
    const { rows: [kept] } = await query("SELECT envelopes ->> $2 AS value FROM dm_messages WHERE id = $1", [known, aliceSecond.id]);
    assert.equal(kept.value, "existing");

    const remaining = await (await call(alice, backfillPath(aliceFirst, aliceSecond), { device: aliceFirst, status: 200 })).json();
    assert.deepEqual(remaining.messages.map((message) => message.id), [old3]);

    const foreign = [{ messageId: (await insert({ [randomUUID()]: envelope() })), envelope: envelope() }];
    assert.equal((await (await upload(foreign)).json()).stored, 0);

    assert.equal((await call(bob, backfillPath(aliceFirst, aliceSecond), { device: aliceFirst })).status, 403);

    await query("UPDATE dm_members SET left_at = now() WHERE conversation_id = $1 AND user_id = $2", [conversation.id, alice.id]);
    const left = await (await call(alice, backfillPath(aliceFirst, aliceSecond), { device: aliceFirst, status: 200 })).json();
    assert.deepEqual(left.messages, []);
    assert.equal((await (await upload([{ messageId: old3, envelope: envelope() }])).json()).stored, 0);
  } finally {
    await new Promise((resolve) => (server ? server.close(resolve) : resolve()));
    await database?.pool.end();
    await admin.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
    await admin.end();
  }
});
