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

test("devices of one account can be renamed and described by any of its verified devices", async () => {
  const admin = new pg.Pool({ connectionString: process.env.DATABASE_URL });
  const name = `ysocial_dm_labels_${randomUUID().replaceAll("-", "")}`;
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
    await migrate(database.db, { migrationsFolder: fileURLToPath(new URL("../drizzle", import.meta.url)) });
    server = app.listen(0, "127.0.0.1");
    await once(server, "listening");
    const base = `http://127.0.0.1:${server.address().port}`;
    const query = (text, values) => database.pool.query(text, values);
    async function account(handle) {
      const { rows: [user] } = await query("INSERT INTO users (handle, display_name, approved_at) VALUES ($1, $1, now()) RETURNING id", [handle]);
      const { rows: [identity] } = await query(
        "INSERT INTO auth_identities (issuer, subject, user_id) VALUES ('https://test.invalid', $1, $2) RETURNING id", [handle, user.id]);
      const token = randomUUID();
      await query(
        "INSERT INTO auth_sessions (token_hash, identity_id, encrypted_tokens, refresh_after, expires_at) VALUES ($1, $2, 'unused', now() + interval '1 day', now() + interval '2 days')",
        [hash(token), identity.id]);
      return { id: user.id, token, first: makeDevice(user.id), second: makeDevice(user.id) };
    }
    const call = (user, path, { method = "GET", body, device } = {}) => fetch(base + path, {
      method,
      headers: {
        Cookie: `session=${user.token}`, Origin: env.APP_ORIGIN, "Content-Type": "application/json",
        ...device?.access(method, path, body === undefined ? "" : JSON.stringify(body)),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const alice = await account("label_alice");
    const mallory = await account("label_mallory");
    await call(alice, "/api/dms/devices", { method: "POST", body: { ...alice.first.registration, kind: "desktop" } });
    await call(alice, "/api/dms/devices", { method: "POST", body: alice.second.registration });
    await call(mallory, "/api/dms/devices", { method: "POST", body: mallory.first.registration });
    const list = async (user) => (await (await call(user, "/api/dms/devices")).json()).devices;
    const find = async (device) => (await list(alice)).find((entry) => entry.id === device.id);
    assert.equal((await find(alice.first)).kind, "desktop");
    assert.equal((await find(alice.second)).kind, null);

    const rename = (actor, target, fields, user = alice) =>
      call(user, `/api/dms/devices/${target.id}`, { method: "PATCH", device: actor, body: { deviceId: actor.id, ...fields } });

    assert.equal((await rename(alice.second, alice.first, { label: "Sneaky" })).status, 403);
    await call(alice, `/api/dms/devices/${alice.second.id}/approve`, { method: "POST", body: alice.first.approval(alice.second, alice.id) });
    assert.equal((await rename(alice.first, alice.second, { label: "  Pixel 9  ", kind: "phone" })).status, 204);
    assert.deepEqual([(await find(alice.second)).label, (await find(alice.second)).kind], ["Pixel 9", "phone"]);
    assert.equal((await rename(alice.second, alice.first, { label: "Desk" })).status, 204);
    assert.equal((await find(alice.first)).label, "Desk");
    assert.equal((await find(alice.first)).kind, "desktop");
    assert.equal((await rename(alice.first, alice.first, { kind: "tablet" })).status, 204);
    assert.equal((await find(alice.first)).kind, "tablet");

    assert.equal((await rename(alice.first, alice.second, {})).status, 400);
    assert.equal((await rename(alice.first, alice.second, { label: "   " })).status, 400);
    assert.equal((await rename(alice.first, alice.second, { label: "x".repeat(61) })).status, 400);
    assert.equal((await rename(alice.first, alice.second, { kind: "toaster" })).status, 400);
    assert.equal((await rename(mallory.first, alice.second, { label: "Mine now" }, mallory)).status, 404);
    assert.equal((await find(alice.second)).label, "Pixel 9");

    const wrongBinding = await fetch(`${base}/api/dms/devices/${alice.second.id}`, {
      method: "PATCH",
      headers: {
        Cookie: `session=${alice.token}`, Origin: env.APP_ORIGIN, "Content-Type": "application/json",
        ...alice.first.access("PATCH", `/api/dms/devices/${alice.second.id}`, "{}"),
      },
      body: JSON.stringify({ deviceId: alice.first.id, label: "Forged" }),
    });
    assert.equal(wrongBinding.status, 403);

    await call(alice, `/api/dms/devices/${alice.second.id}/revoke`, {
      method: "POST", body: { actorId: alice.first.id, signature: alice.first.revocation(alice.second, alice.id) },
    });
    assert.equal((await rename(alice.first, alice.second, { label: "Gone" })).status, 404);
  } finally {
    await new Promise((resolve) => (server ? server.close(resolve) : resolve()));
    await database?.pool.end();
    await admin.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
    await admin.end();
  }
});
