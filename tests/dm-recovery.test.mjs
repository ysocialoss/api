import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { config } from "dotenv";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";
import { makeDevice } from "./helpers/dm-device.mjs";

config({ path: new URL("../.env", import.meta.url), quiet: true });

test("a recovery device is an ordinary approved device that can approve a replacement", async () => {
  const admin = new pg.Pool({ connectionString: process.env.DATABASE_URL });
  const name = `ysocial_dm_recovery_${randomUUID().replaceAll("-", "")}`;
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
    const { rows: [user] } = await query("INSERT INTO users (handle, display_name, approved_at) VALUES ('rec_alice', 'rec_alice', now()) RETURNING id");
    const { rows: [identity] } = await query(
      "INSERT INTO auth_identities (issuer, subject, user_id) VALUES ('https://test.invalid', 'rec_alice', $1) RETURNING id", [user.id]);
    const token = randomUUID();
    await query(
      "INSERT INTO auth_sessions (token_hash, identity_id, encrypted_tokens, refresh_after, expires_at) VALUES ($1, $2, 'unused', now() + interval '1 day', now() + interval '2 days')",
      [hash(token), identity.id]);
    const call = (path, { method = "GET", body, device } = {}) => fetch(base + path, {
      method,
      headers: {
        Cookie: `session=${token}`, Origin: env.APP_ORIGIN, "Content-Type": "application/json",
        ...device?.access(method, path, body === undefined ? "" : JSON.stringify(body)),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const list = async () => (await (await call("/api/dms/devices")).json()).devices;
    const approve = (actor, target) => call(`/api/dms/devices/${target.id}/approve`, { method: "POST", body: actor.approval(target, user.id) });

    const root = makeDevice(user.id);
    const early = makeDevice(user.id);
    assert.equal((await call("/api/dms/devices", { method: "POST", body: { ...early.registration, recovery: true } })).status, 400);
    assert.equal((await call("/api/dms/devices", { method: "POST", body: root.registration })).status, 204);

    const others = Array.from({ length: 7 }, () => makeDevice(user.id));
    for (const device of others) {
      assert.equal((await call("/api/dms/devices", { method: "POST", body: device.registration })).status, 204);
      assert.equal((await approve(root, device)).status, 204);
    }
    const extra = makeDevice(user.id);
    assert.equal((await call("/api/dms/devices", { method: "POST", body: extra.registration })).status, 204);
    assert.equal((await approve(root, extra)).status, 409);

    const recovery = makeDevice(user.id);
    assert.equal((await call("/api/dms/devices", { method: "POST", body: { ...recovery.registration, label: "Recovery key", recovery: true } })).status, 204);
    assert.equal((await approve(root, recovery)).status, 204);
    const rows = await list();
    assert.equal(rows.find((entry) => entry.id === recovery.id).recovery, true);
    assert.equal(rows.find((entry) => entry.id === root.id).recovery, false);

    assert.equal((await approve(recovery, extra)).status, 409);
    for (const device of others.slice(0, 2)) {
      const revoke = await call(`/api/dms/devices/${device.id}/revoke`, {
        method: "POST", body: { actorId: root.id, signature: root.revocation(device, user.id) },
      });
      assert.equal(revoke.status, 204);
    }
    assert.equal((await approve(recovery, extra)).status, 204);
    const restored = (await list()).find((entry) => entry.id === extra.id);
    assert.equal(restored.approvedBy, recovery.id);
    assert.equal(restored.recovery, false);

    const { rows: [exported] } = await query("SELECT count(*)::int AS n FROM dm_devices WHERE user_id = $1 AND recovery", [user.id]);
    assert.equal(exported.n, 1);
  } finally {
    await new Promise((resolve) => (server ? server.close(resolve) : resolve()));
    await database?.pool.end();
    await admin.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
    await admin.end();
  }
});
