import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { config } from "dotenv";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";

config({ path: new URL("../.env", import.meta.url), quiet: true });

test("queue counts reflect open work and hide admin-only queues from moderators", async () => {
  const connection = new pg.Pool({ connectionString: process.env.DATABASE_URL });
  const name = `ysocial_queues_test_${randomUUID().replaceAll("-", "")}`;
  const url = new URL(process.env.DATABASE_URL);
  url.pathname = `/${name}`;
  let database;
  let server;
  try {
    await connection.query(`CREATE DATABASE ${name}`);
    Object.assign(process.env, {
      DATABASE_URL: url.href,
      NODE_ENV: "development",
      APP_ORIGIN: "http://localhost:3000",
      ADMIN_ORIGIN: "http://localhost:3200",
      SESSION_ENCRYPTION_KEY: "a".repeat(64),
    });
    database = await import("../src/db/index.ts");
    const { app } = await import("../src/app.ts");
    const { hash } = await import("../src/auth/secrets.ts");
    await migrate(database.db, { migrationsFolder: fileURLToPath(new URL("../drizzle", import.meta.url)) });

    async function account(handle, role = "user", approved = true) {
      const { rows: [user] } = await database.pool.query(
        "INSERT INTO users (handle, role, approved_at) VALUES ($1, $2, CASE WHEN $3 THEN now() END) RETURNING id",
        [handle, role, approved],
      );
      const { rows: [identity] } = await database.pool.query(
        "INSERT INTO auth_identities (issuer, subject, user_id) VALUES ('https://test.invalid', $1, $2) RETURNING id",
        [handle, user.id],
      );
      const token = randomUUID();
      await database.pool.query(
        "INSERT INTO auth_sessions (token_hash, identity_id, encrypted_tokens, refresh_after, expires_at) VALUES ($1, $2, 'unused', now() + interval '1 day', now() + interval '2 days')",
        [hash(token), identity.id],
      );
      return { id: user.id, cookie: `session=${token}` };
    }
    const admin = await account("admin", "admin");
    const moderator = await account("moderator", "moderator");
    const member = await account("member");
    await account("waiting", "user", false);
    await account("waiting2", "user", false);

    server = app.listen(0, "127.0.0.1");
    await once(server, "listening");
    const base = `http://127.0.0.1:${server.address().port}`;
    const read = (who) => fetch(`${base}/api/admin/queues`, { headers: { Cookie: who.cookie } });

    assert.equal((await fetch(`${base}/api/admin/queues`)).status, 401);
    assert.equal((await read(member)).status, 403);

    const empty = await (await read(admin)).json();
    assert.deepEqual(empty, { role: "admin", reports: 0, appeals: 0, waitlist: 2, flags: 0, contact: 0, safety: 0 });

    await database.pool.query(
      "INSERT INTO reports (reporter_id, reporter_handle, target_type, target_key, target_user_id, target_handle, reason, snapshot) VALUES ($1, 'member', 'user', $2, $2, 'moderator', 'spam', '{}'::jsonb)",
      [member.id, moderator.id],
    );
    await database.pool.query("INSERT INTO contact_messages (message) VALUES ('Please look at this message')");
    await database.pool.query("INSERT INTO contact_messages (message, handled_at) VALUES ('Already handled message', now())");
    await database.pool.query(
      "INSERT INTO csam_incidents (handle, surface, provider, sha256, mime, size) VALUES ('x', 'avatar', 'test', 'abc', 'image/png', 1)",
    );
    await database.pool.query(
      "INSERT INTO csam_incidents (handle, surface, provider, sha256, mime, size, bka_ref) VALUES ('y', 'avatar', 'test', 'def', 'image/png', 1, 'REF')",
    );

    const asAdmin = await (await read(admin)).json();
    assert.equal(asAdmin.role, "admin");
    assert.equal(asAdmin.reports, 1);
    assert.equal(asAdmin.contact, 1);
    assert.equal(asAdmin.safety, 1);

    const response = await read(moderator);
    assert.equal(response.headers.get("cache-control"), "no-store");
    const asModerator = await response.json();
    assert.equal(asModerator.role, "moderator");
    assert.equal(asModerator.reports, 1);
    assert.equal(asModerator.waitlist, 2);
    assert.equal(asModerator.contact, null);
    assert.equal(asModerator.safety, null);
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
