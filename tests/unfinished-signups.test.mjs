import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { config } from "dotenv";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";

config({ path: new URL("../.env", import.meta.url), quiet: true });

test("unfinished signups can be deleted by their owner and are purged when abandoned", async () => {
  const connection = new pg.Pool({ connectionString: process.env.DATABASE_URL });
  const name = `ysocial_unfinished_test_${randomUUID().replaceAll("-", "")}`;
  const url = new URL(process.env.DATABASE_URL);
  url.pathname = `/${name}`;
  let database;
  let server;
  try {
    await connection.query(`CREATE DATABASE ${name}`);
    Object.assign(process.env, { DATABASE_URL: url.href, NODE_ENV: "development", SESSION_ENCRYPTION_KEY: "a".repeat(64) });
    database = await import("../src/db/index.ts");
    const { app } = await import("../src/app.ts");
    const { hash } = await import("../src/auth/secrets.ts");
    const { env } = await import("../src/config.ts");
    const { runRetention } = await import("../src/retention.ts");
    await migrate(database.db, { migrationsFolder: fileURLToPath(new URL("../drizzle", import.meta.url)) });
    server = app.listen(0, "127.0.0.1");
    await once(server, "listening");
    const base = `http://127.0.0.1:${server.address().port}`;
    const query = (text, values) => database.pool.query(text, values);
    const count = async (text, values) => (await query(text, values)).rowCount;

    async function identity(subject, userId = null) {
      const { rows: [row] } = await query(
        "INSERT INTO auth_identities (issuer, subject, username, display_name, user_id, pending_invite_code) VALUES ('https://test.invalid', $1, $1, $1, $2, 'AbCdEfGhIjKlMnOpQrStUv') RETURNING id",
        [subject, userId],
      );
      return row.id;
    }
    async function session(identityId, expires = "now() + interval '2 days'") {
      const token = randomUUID();
      await query(
        `INSERT INTO auth_sessions (token_hash, identity_id, encrypted_tokens, refresh_after, expires_at) VALUES ($1, $2, 'unused', now() + interval '1 day', ${expires})`,
        [hash(token), identityId],
      );
      return token;
    }
    const discard = (token, origin = env.APP_ORIGIN) => fetch(`${base}/auth/me`, {
      method: "DELETE",
      headers: { Cookie: `session=${token}`, Origin: origin },
    });

    const pending = await identity("pending");
    const token = await session(pending);
    const otherDevice = await session(pending);
    assert.equal((await discard(token, "https://evil.invalid")).status, 403);
    assert.equal(await count("SELECT 1 FROM auth_identities WHERE id = $1", [pending]), 1);
    const response = await discard(token);
    assert.equal(response.status, 204);
    assert.match(response.headers.get("set-cookie") ?? "", /session=;/);
    assert.equal(await count("SELECT 1 FROM auth_identities WHERE id = $1", [pending]), 0);
    assert.equal(await count("SELECT 1 FROM auth_sessions WHERE identity_id = $1", [pending]), 0);
    assert.equal((await (await fetch(`${base}/auth/me`, { headers: { Cookie: `session=${otherDevice}` } })).json()).authenticated, false);
    assert.equal((await discard(token)).status, 401);

    const { rows: [user] } = await query("INSERT INTO users (handle, approved_at) VALUES ('member', now()) RETURNING id");
    const member = await identity("member", user.id);
    assert.equal((await discard(await session(member))).status, 409);
    assert.equal(await count("SELECT 1 FROM users WHERE id = $1", [user.id]), 1);

    const abandoned = await identity("abandoned");
    await identity("recent");
    const stillSignedIn = await identity("signed-in");
    await session(stillSignedIn);
    const expired = await identity("expired");
    await session(expired, "now() - interval '1 day'");
    await query("UPDATE auth_identities SET last_sign_in_at = now() - interval '31 days' WHERE id = ANY($1)", [[abandoned, stillSignedIn, expired, member]]);
    await query("UPDATE auth_identities SET user_id = NULL, deleted_at = now() WHERE id = $1", [member]);
    const removed = await runRetention(database.pool);
    assert.equal(removed.unfinished_signups, 2);
    const left = (await query("SELECT subject FROM auth_identities ORDER BY subject")).rows.map((row) => row.subject);
    assert.deepEqual(left, ["member", "recent", "signed-in"]);
  } finally {
    if (server) {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    }
    await database?.pool.end();
    await connection.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
    await connection.end();
  }
});
