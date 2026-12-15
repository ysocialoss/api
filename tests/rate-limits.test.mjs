import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { config } from "dotenv";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";

config({ path: new URL("../.env", import.meta.url), quiet: true });

test("rate limits count in Postgres, reset per window, fail open and answer 429 with Retry-After", async (t) => {
  const admin = new pg.Pool({ connectionString: process.env.DATABASE_URL });
  const name = `ysocial_rate_limits_${randomUUID().replaceAll("-", "")}`;
  const url = new URL(process.env.DATABASE_URL);
  url.pathname = `/${name}`;
  let database;
  let server;
  try {
    await admin.query(`CREATE DATABASE ${name}`);
    Object.assign(process.env, {
      DATABASE_URL: url.href, NODE_ENV: "test", APP_ORIGIN: "http://localhost:3000",
      RATE_LIMITS_ENABLED: "true", RATE_LIMIT_IP_PER_MINUTE: "5", TRUST_PROXY: "", CLIENT_IP_HEADER: "",
    });
    database = await import("../src/db/index.ts");
    const { app } = await import("../src/app.ts");
    const { hash } = await import("../src/auth/secrets.ts");
    const limits = await import("../src/rate-limits.ts");
    await migrate(database.db, { migrationsFolder: fileURLToPath(new URL("../drizzle", import.meta.url)) });
    server = app.listen(0, "127.0.0.1");
    await once(server, "listening");
    const base = `http://127.0.0.1:${server.address().port}`;
    const query = (text, values) => database.pool.query(text, values);
    const hits = async (key) => (await query("SELECT hits FROM rate_limits WHERE key = $1", [key])).rows[0]?.hits;

    await t.test("counts hits per key and resets in the next window", async () => {
      const start = Math.ceil(Date.now() / 600_000) * 600_000 + 1_000;
      for (let count = 0; count < 3; count += 1) await limits.consume("contact", "198.51.100.1", start);
      await assert.rejects(limits.consume("contact", "198.51.100.1", start), (error) =>
        error instanceof limits.RateLimitError && error.status === 429 && error.code === "contact_rate_limited"
        && error.retryAfterSeconds === 599 && error.limit === 3);
      await limits.consume("contact", "198.51.100.2", start);
      assert.equal(await hits("contact:198.51.100.1"), 4);
      await limits.consume("contact", "198.51.100.1", start + 600_000);
      assert.equal(await hits("contact:198.51.100.1"), 1);
    });

    await t.test("voice state writes are limited per person", async () => {
      const start = Math.ceil(Date.now() / 60_000) * 60_000 + 1_000;
      const person = randomUUID();
      for (let count = 0; count < limits.policies.voice_state.limit; count += 1) await limits.consume("voice_state", person, start);
      await assert.rejects(limits.consume("voice_state", person, start), (error) =>
        error instanceof limits.RateLimitError && error.status === 429 && error.limit === 120);
      await limits.consume("voice_state", randomUUID(), start);
    });

    await t.test("IPv6 clients share a counter per /64", () => {
      assert.equal(limits.clientKey({ ip: "2001:db8:1:2:aaaa::1" }), "2001:db8:1:2::/64");
      assert.equal(limits.clientKey({ ip: "2001:db8:1:2:bbbb::9" }), "2001:db8:1:2::/64");
      assert.equal(limits.clientKey({ ip: "::ffff:203.0.113.4" }), "203.0.113.4");
      assert.equal(limits.clientKey({ ip: undefined }), "unknown");
    });

    await t.test("a failing counter query lets the request through", async (t) => {
      t.mock.method(database.pool, "query", async () => { throw new Error("database down"); });
      t.mock.method(console, "error", () => {});
      for (let count = 0; count < 10; count += 1) await limits.consume("contact", "198.51.100.3");
    });

    await t.test("per-user limits reject writes with rate_limited", async () => {
      const { rows: [user] } = await query("INSERT INTO users (handle, display_name, approved_at) VALUES ('rl_poster', 'rl_poster', now()) RETURNING id");
      const { rows: [identity] } = await query(
        "INSERT INTO auth_identities (issuer, subject, user_id) VALUES ('https://test.invalid', 'rl_poster', $1) RETURNING id", [user.id]);
      const token = randomUUID();
      await query(
        "INSERT INTO auth_sessions (token_hash, identity_id, encrypted_tokens, refresh_after, expires_at) VALUES ($1, $2, 'unused', now() + interval '1 day', now() + interval '2 days')",
        [hash(token), identity.id]);
      for (let count = 0; count < limits.policies.post_create.limit; count += 1) await limits.limitUser("post_create", user.id);
      const response = await fetch(`${base}/api/posts`, {
        method: "POST",
        headers: { Cookie: `session=${token}`, Origin: "http://localhost:3000", "Content-Type": "application/json" },
        body: JSON.stringify({ content: "one post too many" }),
      });
      assert.equal(response.status, 429);
      assert.equal((await response.json()).error, "rate_limited");
      assert.ok(Number(response.headers.get("retry-after")) >= 1);
      assert.equal(response.headers.get("ratelimit-policy"), "30;w=600");
      assert.equal(await query("SELECT 1 FROM posts").then((result) => result.rowCount), 0);
    });

    await t.test("song search is counted in Postgres and answers song_search_limit", async () => {
      const { rows: [user] } = await query("INSERT INTO users (handle, display_name, approved_at) VALUES ('rl_songs', 'rl_songs', now()) RETURNING id");
      const { rows: [identity] } = await query(
        "INSERT INTO auth_identities (issuer, subject, user_id) VALUES ('https://test.invalid', 'rl_songs', $1) RETURNING id", [user.id]);
      const token = randomUUID();
      await query(
        "INSERT INTO auth_sessions (token_hash, identity_id, encrypted_tokens, refresh_after, expires_at) VALUES ($1, $2, 'unused', now() + interval '1 day', now() + interval '2 days')",
        [hash(token), identity.id]);
      for (let count = 0; count < limits.policies.song_search.limit; count += 1) await limits.limitUser("song_search", user.id);
      const response = await fetch(`${base}/api/songs/search?q=daft`, { headers: { Cookie: `session=${token}` } });
      assert.equal(response.status, 429);
      assert.equal((await response.json()).error, "song_search_limit");
      assert.equal(response.headers.get("ratelimit-policy"), "150;w=600");
    });

    await t.test("the per-IP baseline caps /api but not health checks", async () => {
      // Stay inside one fixed one-minute window for the whole test.
      const left = 60_000 - (Date.now() % 60_000);
      if (left < 5_000) await new Promise((resolve) => setTimeout(resolve, left + 50));
      await query("DELETE FROM rate_limits WHERE key LIKE 'ip:%'");
      const statuses = [];
      for (let count = 0; count < 6; count += 1) statuses.push((await fetch(`${base}/api/changelog`)).status);
      // Requests counted before this test (the post above) may share the window; the cap is what matters.
      assert.equal(statuses.filter((status) => status === 429).length, 1);
      const limited = await fetch(`${base}/api/changelog`);
      assert.equal(limited.status, 429);
      assert.ok(Number(limited.headers.get("retry-after")) >= 1);
      assert.equal(limited.headers.get("ratelimit-policy"), "5;w=60");
      assert.notEqual((await fetch(`${base}/live`)).status, 429);
      assert.notEqual((await fetch(`${base}/api/status`)).status, 429);
    });
  } finally {
    await new Promise((resolve) => (server ? server.close(resolve) : resolve()));
    await database?.pool.end();
    await admin.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
    await admin.end();
  }
});
