import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { config } from "dotenv";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";

config({ path: new URL("../.env", import.meta.url), quiet: true });

test("admins manage the payment calendar and other roles cannot see it", async () => {
  const connection = new pg.Pool({ connectionString: process.env.DATABASE_URL });
  const name = `ysocial_payments_test_${randomUUID().replaceAll("-", "")}`;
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

    server = app.listen(0, "127.0.0.1");
    await once(server, "listening");
    const base = `http://127.0.0.1:${server.address().port}`;
    const call = (who, path, method = "GET", body) => fetch(`${base}/api/admin/payments${path}`, {
      method,
      headers: {
        Cookie: who.cookie,
        Origin: "http://localhost:3200",
        ...(body ? { "Content-Type": "application/json" } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    const hosting = {
      name: "Hetzner server", payer: "Marcel", amount: "49.90", currency: "eur", frequency: "monthly", startsOn: "2026-01-31",
    };

    assert.equal((await fetch(`${base}/api/admin/payments`)).status, 401);
    assert.equal((await call(member, "")).status, 403);
    assert.equal((await call(moderator, "")).status, 403);
    assert.equal((await call(moderator, "", "POST", hosting)).status, 403);

    const created = await call(admin, "", "POST", hosting);
    assert.equal(created.status, 201);
    const payment = await created.json();
    assert.equal(payment.amount, "49.90");
    assert.equal(payment.currency, "EUR");
    assert.equal(payment.endsOn, null);
    assert.equal(payment.notes, "");

    for (const bad of [
      { ...hosting, amount: "-1" },
      { ...hosting, amount: "1.234" },
      { ...hosting, currency: "EURO" },
      { ...hosting, frequency: "weekly" },
      { ...hosting, startsOn: "2026-02-30" },
      { ...hosting, endsOn: "2025-12-31" },
      { ...hosting, name: " " },
    ]) assert.equal((await call(admin, "", "POST", bad)).status, 400, JSON.stringify(bad));

    const patched = await call(admin, `/${payment.id}`, "PATCH", { amount: "59", payer: "Company card", endsOn: "2027-01-31" });
    assert.equal(patched.status, 200);
    const saved = await patched.json();
    assert.equal(saved.amount, "59.00");
    assert.equal(saved.payer, "Company card");
    assert.equal(saved.name, "Hetzner server");
    assert.equal((await call(admin, `/${payment.id}`, "PATCH", { startsOn: "2027-06-01" })).status, 400);

    // The edit dialog sends every field back, the open-ended end date as null.
    const full = await call(admin, `/${payment.id}`, "PATCH", {
      name: "Hetzner server", payer: "Marcel", amount: "49.90", currency: "EUR", frequency: "bimonthly",
      startsOn: "2026-01-31", endsOn: null, notes: "CX52",
    });
    assert.equal(full.status, 200);
    const edited = await full.json();
    assert.equal(edited.frequency, "bimonthly");
    assert.equal(edited.endsOn, null);
    assert.equal(edited.amount, "49.90");
    assert.equal((await call(admin, `/${payment.id}`, "PATCH", { id: payment.id, name: "x" })).status, 400);
    assert.equal((await call(moderator, `/${payment.id}`, "PATCH", { amount: "1" })).status, 403);

    const listed = await (await call(admin, "")).json();
    assert.deepEqual(listed.payments.map((item) => item.id), [payment.id]);

    assert.equal((await call(admin, `/${payment.id}`, "DELETE")).status, 204);
    assert.equal((await call(admin, `/${payment.id}`, "DELETE")).status, 404);
    assert.equal((await call(admin, "/not-an-id", "DELETE")).status, 404);
    assert.deepEqual((await (await call(admin, "")).json()).payments, []);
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
