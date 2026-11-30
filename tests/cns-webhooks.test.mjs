import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { config } from "dotenv";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";

config({ path: new URL("../.env", import.meta.url), quiet: true });

const issuer = "https://cns.test";
const secret = "whsec_test_secret";

test("CNS webhooks verify signatures and keep identities, sessions and accounts in step", async () => {
  const connection = new pg.Pool({ connectionString: process.env.DATABASE_URL });
  const name = `ysocial_cns_webhooks_test_${randomUUID().replaceAll("-", "")}`;
  const url = new URL(process.env.DATABASE_URL);
  url.pathname = `/${name}`;
  const discovery = createServer((_req, res) => {
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify({ issuer, token_endpoint: "http://127.0.0.1/token", jwks_uri: "http://127.0.0.1/keys" }));
  });
  discovery.listen(0, "127.0.0.1");
  await once(discovery, "listening");
  let database;
  let server;
  try {
    await connection.query(`CREATE DATABASE ${name}`);
    Object.assign(process.env, {
      DATABASE_URL: url.href,
      NODE_ENV: "development",
      APP_ORIGIN: "http://localhost:3000",
      SESSION_ENCRYPTION_KEY: "a".repeat(64),
      CNS_WEBHOOK_SECRET: secret,
      CNS_CLIENT_ID: "ysocial",
      CNS_DISCOVERY_URL: `http://127.0.0.1:${discovery.address().port}/`,
    });
    database = await import("../src/db/index.ts");
    const { app } = await import("../src/app.ts");
    const { hash } = await import("../src/auth/secrets.ts");
    const { signWebhook } = await import("../src/auth/webhook.ts");
    const { runRetention } = await import("../src/retention.ts");
    await migrate(database.db, { migrationsFolder: fileURLToPath(new URL("../drizzle", import.meta.url)) });
    const query = (text, values) => database.pool.query(text, values);
    const one = async (text, values) => (await query(text, values)).rows[0];

    async function account(subject, { onboarded = true, role = "user" } = {}) {
      let userId = null;
      if (onboarded) {
        userId = (await one(
          "INSERT INTO users (handle, role, approved_at) VALUES ($1, $2, now()) RETURNING id",
          [`h${subject}`, role],
        )).id;
      }
      const identity = await one(
        `INSERT INTO auth_identities (issuer, subject, user_id, username, display_name, picture, profile_synced_at, last_sign_in_at)
         VALUES ($1, $2, $3, 'old_name', 'Old Name', 'https://img.test/old.png', now() - interval '1 hour', now() - interval '1 hour') RETURNING id`,
        [issuer, String(subject), userId],
      );
      const token = randomUUID();
      await query(
        "INSERT INTO auth_sessions (token_hash, identity_id, encrypted_tokens, refresh_after, expires_at) VALUES ($1, $2, 'unused', now() + interval '1 day', now() + interval '2 days')",
        [hash(token), identity.id],
      );
      return { subject: String(subject), userId, identityId: identity.id, cookie: `session=${token}` };
    }
    const row = (who) => one("SELECT * FROM auth_identities WHERE id = $1", [who.identityId]);
    const sessions = async (who) => (await query("SELECT 1 FROM auth_sessions WHERE identity_id = $1", [who.identityId])).rowCount;

    server = app.listen(0, "127.0.0.1");
    await once(server, "listening");
    const base = `http://127.0.0.1:${server.address().port}`;
    const me = async (who) => (await (await fetch(`${base}/auth/me`, { headers: { Cookie: who.cookie } })).json()).authenticated;

    function event(type, data, { id = randomUUID(), at = new Date() } = {}) {
      return { id, type, created_at: at.toISOString(), data };
    }
    function deliver(envelope, { secretOverride = secret, timestamp = String(Math.floor(Date.now() / 1000)), headers = {}, raw } = {}) {
      const body = Buffer.from(raw ?? JSON.stringify(envelope));
      return fetch(`${base}/webhooks/cns`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "CNS-Webhook-Id": envelope.id,
          "CNS-Webhook-Event": envelope.type,
          "CNS-Webhook-Timestamp": timestamp,
          "CNS-Webhook-Signature": signWebhook(secretOverride, timestamp, body),
          ...headers,
        },
        body,
      });
    }
    const activeStatus = { status: "active", restrictions: [], automated: false };
    const profile = (id, extra = {}) => ({
      id: Number(id), username: "new_name", display_name: "New Name", avatar: "https://img.test/new.png",
      created_at: "2026-01-02T03:04:05Z", ...extra,
    });

    {
      const alice = await account(1001);
      const good = event("user.updated", { user: profile(alice.subject), account_status: activeStatus, changes: ["username"] });
      assert.equal((await deliver(good, { secretOverride: "whsec_other" })).status, 401);
      assert.equal((await deliver(good, { headers: { "CNS-Webhook-Signature": "" } })).status, 401);
      assert.equal((await deliver(good, { headers: { "CNS-Webhook-Timestamp": "" } })).status, 401);
      const tampered = JSON.stringify({ ...good, data: { ...good.data, user: profile(alice.subject, { username: "evil" }) } });
      const signedForOriginal = signWebhook(secret, String(Math.floor(Date.now() / 1000)), Buffer.from(JSON.stringify(good)));
      assert.equal((await deliver(good, { raw: tampered, headers: { "CNS-Webhook-Signature": signedForOriginal } })).status, 401);
      const old = String(Math.floor(Date.now() / 1000) - 400);
      assert.equal((await deliver(good, { timestamp: old })).status, 400);
      assert.equal((await deliver(good, { raw: "not json" })).status, 400);
      assert.equal((await deliver(good, { raw: JSON.stringify({ nope: true }) })).status, 400);
      assert.equal((await deliver(good, { headers: { "CNS-Webhook-Id": "someone-else" } })).status, 400);
      assert.equal((await deliver(good, { headers: { "CNS-Webhook-Event": "user.deleted" } })).status, 400);
      assert.equal((await row(alice)).username, "old_name");
      assert.equal((await query("SELECT 1 FROM cns_webhook_events")).rowCount, 0);
    }

    const ping = event("ping", { client_id: "ysocial" });
    assert.equal((await deliver(ping)).status, 204);
    assert.equal((await deliver(event("user.mystery", { whatever: 1 }))).status, 204);
    assert.equal((await query("SELECT 1 FROM cns_webhook_events")).rowCount, 0);

    const bob = await account(2001);
    const first = event("user.updated", {
      user: profile(bob.subject),
      account_status: { status: "limited", restrictions: ["connect_apps", "username_discovery"], automated: true, reason_code: "spam", since: "2026-10-01T12:00:00Z", expires_at: "2026-11-01T12:00:00.123456789Z" },
      changes: ["username", "avatar", "account_status"],
    });
    assert.equal((await deliver(first)).status, 204);
    let current = await row(bob);
    assert.equal(current.username, "new_name");
    assert.equal(current.display_name, "New Name");
    assert.equal(current.picture, "https://img.test/new.png");
    assert.equal(current.cns_status, "limited");
    assert.deepEqual(current.cns_restrictions, ["connect_apps", "username_discovery"]);
    assert.equal(current.cns_status_reason, "spam");
    assert.equal(current.cns_status_automated, true);
    assert.equal(current.cns_status_since.toISOString(), "2026-10-01T12:00:00.000Z");
    assert.equal(current.cns_status_expires_at.toISOString(), "2026-11-01T12:00:00.123Z");
    assert.equal((await me(bob)), true);

    await query("UPDATE auth_identities SET username = 'manual' WHERE id = $1", [bob.identityId]);
    assert.equal((await deliver(first)).status, 204);
    assert.equal((await row(bob)).username, "manual", "a repeated event id is not applied twice");
    assert.equal((await query("SELECT 1 FROM cns_webhook_events WHERE event_id = $1", [first.id])).rowCount, 1);

    const older = event("user.updated", {
      user: profile(bob.subject, { username: "ancient", display_name: null, avatar: null }),
      account_status: activeStatus,
      changes: ["username"],
    }, { at: new Date(Date.now() - 3_600_000 * 24) });
    assert.equal((await deliver(older)).status, 204);
    current = await row(bob);
    assert.equal(current.username, "manual", "an event older than the stored profile is skipped");
    assert.equal(current.cns_status, "limited", "an event older than the stored status is skipped");

    const cleared = event("user.updated", {
      user: profile(bob.subject, { username: "user_deadbeef", display_name: null, avatar: null }),
      account_status: { status: "very_limited", restrictions: ["avatar_change"], automated: false },
      changes: ["username", "avatar", "account_status"],
    }, { at: new Date(Date.now() + 1000) });
    assert.equal((await deliver(cleared)).status, 204);
    current = await row(bob);
    assert.equal(current.username, "user_deadbeef");
    assert.equal(current.display_name, "");
    assert.equal(current.picture, null);
    assert.equal(current.cns_status, "very_limited");
    assert.equal(current.cns_status_reason, null);
    assert.equal(current.cns_status_expires_at, null);

    const limitedOnly = event("user.updated", {
      user: { id: Number(bob.subject) },
      account_status: { status: "suspended", restrictions: ["avatar_change", "app_data_write"], automated: false, reason_code: "abuse" },
      changes: ["account_status"],
    }, { at: new Date(Date.now() + 2000) });
    assert.equal((await deliver(limitedOnly)).status, 204);
    current = await row(bob);
    assert.equal(current.cns_status, "suspended");
    assert.equal(current.username, "user_deadbeef", "a status-only event leaves the profile alone");

    const badAvatar = event("user.updated", {
      user: profile(bob.subject, { avatar: "javascript:alert(1)" }),
      account_status: activeStatus,
      changes: ["avatar"],
    }, { at: new Date(Date.now() + 3000) });
    assert.equal((await deliver(badAvatar)).status, 204);
    current = await row(bob);
    assert.equal(current.picture, null, "an avatar that is not an https URL is dropped");
    assert.equal(current.cns_status, "active");

    const malformed = event("user.updated", { user: { id: "abc" }, account_status: activeStatus, changes: [] });
    assert.equal((await deliver(malformed)).status, 400);
    assert.equal((await query("SELECT 1 FROM cns_webhook_events WHERE event_id = $1", [malformed.id])).rowCount, 0, "a rejected event can be redelivered");

    assert.equal((await deliver(event("user.updated", { user: profile(999999), account_status: activeStatus, changes: [] }))).status, 204);

    const carol = await account(3001);
    await query(
      "INSERT INTO auth_sessions (token_hash, identity_id, encrypted_tokens, refresh_after, expires_at) VALUES ($1, $2, 'unused', now() + interval '1 day', now() + interval '2 days')",
      [hash("carol-second-device"), carol.identityId],
    );
    assert.equal(await sessions(carol), 2);
    const otherApp = event("app.disconnected", { user_id: Number(carol.subject), client_id: "another-app" });
    assert.equal((await deliver(otherApp)).status, 204);
    assert.equal(await sessions(carol), 2, "disconnects of other apps are ignored");
    const beforeLogin = event("app.disconnected", { user_id: Number(carol.subject), client_id: "ysocial" }, { at: new Date(Date.now() - 2 * 3_600_000) });
    assert.equal((await deliver(beforeLogin)).status, 204);
    assert.equal(await sessions(carol), 2, "a disconnect older than the latest sign-in keeps the newer session");
    const disconnected = event("app.disconnected", { user_id: Number(carol.subject), client_id: "ysocial" });
    assert.equal((await deliver(disconnected)).status, 204);
    assert.equal(await sessions(carol), 0);
    assert.equal(await me(carol), false);
    assert.equal((await one("SELECT 1 AS ok FROM users WHERE id = $1", [carol.userId])).ok, 1, "disconnecting keeps the account");
    assert.equal((await row(carol)).deleted_at, null);
    assert.equal((await row(carol)).session_version, 1);
    assert.equal((await deliver(event("app.disconnected", { user_id: 123456789, client_id: "ysocial" }))).status, 204);

    const dave = await account(4001);
    const daveOwnPost = (await one("INSERT INTO posts (author_id, content) VALUES ($1, 'bye') RETURNING id", [dave.userId])).id;
    const erin = await account(5001);
    const deleted = event("user.deleted", { user_id: Number(dave.subject) });
    assert.equal((await deliver(deleted)).status, 204);
    assert.equal((await query("SELECT 1 FROM users WHERE id = $1", [dave.userId])).rowCount, 0);
    assert.equal((await query("SELECT 1 FROM posts WHERE id = $1", [daveOwnPost])).rowCount, 0);
    assert.equal(await sessions(dave), 0);
    assert.equal(await me(dave), false);
    current = await row(dave);
    assert.notEqual(current.deleted_at, null);
    assert.equal(current.username, "");
    assert.equal(current.picture, null);
    assert.equal(current.user_id, null);
    assert.equal((await query("SELECT 1 FROM deleted_accounts WHERE user_id = $1", [dave.userId])).rowCount, 1);
    assert.equal((await deliver(deleted)).status, 204);
    assert.equal((await deliver(event("user.deleted", { user_id: Number(dave.subject) }))).status, 204);
    assert.equal((await query("SELECT 1 FROM users WHERE id = $1", [erin.userId])).rowCount, 1, "other accounts are untouched");
    assert.equal((await deliver(event("user.updated", { user: profile(dave.subject), account_status: activeStatus, changes: ["username"] }, { at: new Date(Date.now() + 5000) }))).status, 204);
    assert.equal((await row(dave)).username, "", "a late update does not resurrect a deleted identity");

    const frank = await account(6001, { onboarded: false });
    assert.equal((await deliver(event("user.deleted", { user_id: Number(frank.subject) }))).status, 204);
    current = await row(frank);
    assert.notEqual(current.deleted_at, null);
    assert.equal(current.username, "");
    assert.equal(await sessions(frank), 0);

    const root = await account(7001, { role: "admin" });
    assert.equal((await deliver(event("user.deleted", { user_id: Number(root.subject) }))).status, 204);
    assert.equal((await query("SELECT 1 FROM users WHERE id = $1", [root.userId])).rowCount, 0, "CNS deletion also removes admin accounts");

    await query("UPDATE cns_webhook_events SET received_at = now() - interval '8 days' WHERE event_id = $1", [first.id]);
    const removed = await runRetention(database.pool);
    assert.equal(removed.cns_webhook_events, 1);
  } finally {
    if (server) {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    }
    discovery.close();
    await database?.pool.end();
    await connection.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
    await connection.end();
  }
});
