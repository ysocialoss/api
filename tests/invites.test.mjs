import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { config } from "dotenv";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";

config({ path: new URL("../.env", import.meta.url), quiet: true });

test("invites respect the allowance, are redeemed once and approve the new user", async (t) => {
  const connection = new pg.Pool({ connectionString: process.env.DATABASE_URL });
  const name = `ysocial_invites_test_${randomUUID().replaceAll("-", "")}`;
  const url = new URL(process.env.DATABASE_URL);
  url.pathname = `/${name}`;
  let database;
  let server;
  try {
    await connection.query(`CREATE DATABASE ${name}`);
    Object.assign(process.env, {
      DATABASE_URL: url.href,
      NODE_ENV: "development",
      SESSION_ENCRYPTION_KEY: "a".repeat(64),
      INVITES_PER_USER: "2",
      ADMIN_ORIGIN: "http://localhost:3200",
    });
    database = await import("../src/db/index.ts");
    const { app } = await import("../src/app.ts");
    const { hash } = await import("../src/auth/secrets.ts");
    const { env } = await import("../src/config.ts");
    await migrate(database.db, {
      migrationsFolder: fileURLToPath(new URL("../drizzle", import.meta.url)),
    });
    server = app.listen(0, "127.0.0.1");
    await once(server, "listening");
    const base = `http://127.0.0.1:${server.address().port}`;
    const query = (text, values) => database.pool.query(text, values);

    async function session(identityId) {
      const token = randomUUID();
      await query(
        "INSERT INTO auth_sessions (token_hash, identity_id, encrypted_tokens, refresh_after, expires_at) VALUES ($1, $2, 'unused', now() + interval '1 day', now() + interval '2 days')",
        [hash(token), identityId],
      );
      return token;
    }
    async function member(handle, approved) {
      const { rows: [user] } = await query(
        `INSERT INTO users (handle, approved_at) VALUES ($1, ${approved ? "now()" : "NULL"}) RETURNING id`,
        [handle],
      );
      const { rows: [identity] } = await query(
        "INSERT INTO auth_identities (issuer, subject, username, user_id) VALUES ('https://test.invalid', $1, $1, $2) RETURNING id",
        [handle, user.id],
      );
      return { id: user.id, token: await session(identity.id) };
    }
    const call = (token, path, method = "GET", body) => fetch(base + path, {
      method,
      headers: {
        Cookie: `session=${token}`,
        Origin: env.APP_ORIGIN,
        "Content-Type": "application/json",
      },
      body: body ? JSON.stringify(body) : undefined,
    });

    const inviter = await member("inviter", true);
    const waiting = await member("waiting", false);

    assert.equal((await call(waiting.token, "/api/invites", "POST")).status, 403);

    const first = await (await call(inviter.token, "/api/invites", "POST")).json();
    assert.equal((await call(inviter.token, "/api/invites", "POST")).status, 201);
    const blocked = await call(inviter.token, "/api/invites", "POST");
    assert.equal(blocked.status, 409);
    assert.equal((await blocked.json()).error, "invite_limit_reached");

    const listed = await (await call(inviter.token, "/api/invites")).json();
    assert.equal(listed.allowance, 2);
    assert.equal(listed.used, 2);
    assert.equal(listed.remaining, 0);

    await query("UPDATE users SET invite_allowance = 3 WHERE id = $1", [inviter.id]);
    const third = await call(inviter.token, "/api/invites", "POST");
    assert.equal(third.status, 201);
    const thirdInvite = await third.json();
    assert.equal((await call(inviter.token, "/api/invites", "POST")).status, 409);

    const revoke = await call(inviter.token, `/api/invites/${thirdInvite.id}`, "DELETE");
    assert.equal(revoke.status, 204);
    assert.equal((await call(inviter.token, `/api/invites/${thirdInvite.id}`, "DELETE")).status, 404);
    assert.equal((await call(inviter.token, "/api/invites", "POST")).status, 409);
    assert.equal((await (await fetch(`${base}/api/invites/${thirdInvite.code}`)).json()).valid, false);
    assert.equal((await call(waiting.token, "/api/invites/redeem", "POST", { code: thirdInvite.code })).status, 400);
    const revokedRow = (await (await call(inviter.token, "/api/invites")).json()).invites.find((invite) => invite.id === thirdInvite.id);
    assert.equal(revokedRow.status, "revoked");

    const publicCheck = await (await fetch(`${base}/api/invites/${first.code}`)).json();
    assert.equal(publicCheck.valid, true);
    assert.equal(publicCheck.inviter.handle, "inviter");
    assert.equal((await (await fetch(`${base}/api/invites/${"x".repeat(20)}`)).json()).valid, false);

    assert.equal((await call(waiting.token, "/api/invites/redeem", "POST", { code: "short" })).status, 400);
    const results = await Promise.all([
      call(waiting.token, "/api/invites/redeem", "POST", { code: first.code }),
      call(waiting.token, "/api/invites/redeem", "POST", { code: first.code }),
    ]);
    assert.deepEqual(results.map((response) => response.status).sort(), [204, 409]);
    const { rows: [approved] } = await query("SELECT approved_at FROM users WHERE id = $1", [waiting.id]);
    assert.ok(approved.approved_at);
    assert.equal((await (await fetch(`${base}/api/invites/${first.code}`)).json()).valid, false);

    const afterUse = await (await call(inviter.token, "/api/invites")).json();
    const used = afterUse.invites.find((invite) => invite.id === first.id);
    assert.equal(used.redeemedBy.handle, "waiting");
    assert.equal(used.status, "redeemed");
    assert.equal((await call(inviter.token, `/api/invites/${first.id}`, "DELETE")).status, 404);

    await query("UPDATE invites SET expires_at = now() - interval '1 day' WHERE inviter_id = $1 AND redeemed_at IS NULL", [inviter.id]);
    const expired = await (await call(inviter.token, "/api/invites")).json();
    assert.deepEqual(expired.invites.map((invite) => invite.status).sort(), ["expired", "redeemed", "revoked"]);
    assert.equal(expired.used, 3);
    assert.equal(expired.remaining, 0);
    const expiredRow = expired.invites.find((invite) => invite.status === "expired");
    assert.equal((await call(inviter.token, `/api/invites/${expiredRow.id}`, "DELETE")).status, 404);
    assert.equal((await call(inviter.token, "/api/invites", "POST")).status, 409);
    await query("UPDATE users SET invite_allowance = 4 WHERE id = $1", [inviter.id]);
    assert.equal((await call(inviter.token, "/api/invites", "POST")).status, 201);

    async function onboarding(username, pendingCode) {
      const { rows: [identity] } = await query(
        "INSERT INTO auth_identities (issuer, subject, username, pending_invite_code) VALUES ('https://test.invalid', $1, $1, $2) RETURNING id",
        [username, pendingCode],
      );
      return session(identity.id);
    }
    const profile = (token, handle) => call(token, "/auth/profile", "POST", {
      handle,
      acceptTerms: true,
      ageConfirmed: true,
    });

    const fresh = await (await call(inviter.token, "/api/invites")).json();
    const code = fresh.invites.find((invite) => !invite.redeemedAt).code;
    const invitedToken = await onboarding("invitee", code);
    const joined = await profile(invitedToken, "invitee");
    assert.equal(joined.status, 201);
    const { rows: [invitee] } = await query("SELECT id, approved_at FROM users WHERE handle = 'invitee'");
    assert.ok(invitee.approved_at);
    const { rows: [redeemed] } = await query("SELECT redeemed_by FROM invites WHERE code = $1", [code]);
    assert.equal(redeemed.redeemed_by, invitee.id);
    const { rows: [cleared] } = await query("SELECT pending_invite_code FROM auth_identities WHERE username = 'invitee'");
    assert.equal(cleared.pending_invite_code, null);

    const stale = await onboarding("latecomer", code);
    assert.equal((await profile(stale, "latecomer")).status, 201);
    const { rows: [late] } = await query("SELECT approved_at FROM users WHERE handle = 'latecomer'");
    assert.equal(late.approved_at, null);

    const bogus = await onboarding("bogus", "A".repeat(22));
    assert.equal((await profile(bogus, "bogus")).status, 201);
    const { rows: [bogusUser] } = await query("SELECT approved_at FROM users WHERE handle = 'bogus'");
    assert.equal(bogusUser.approved_at, null);

    const staff = await member("staffer", true);
    await query("UPDATE users SET role = 'admin' WHERE id = $1", [staff.id]);
    const setAllowance = (allowance, token = staff.token) => fetch(`${base}/api/admin/users/${inviter.id}/invites`, {
      method: "PATCH",
      headers: { Cookie: `session=${token}`, Origin: "http://localhost:3200", "Content-Type": "application/json" },
      body: JSON.stringify({ allowance }),
    });
    assert.equal((await setAllowance(-1)).status, 400);
    assert.equal((await setAllowance(1.5)).status, 400);
    assert.equal((await setAllowance(7, inviter.token)).status, 403);
    assert.equal((await setAllowance(7)).status, 204);
    const detail = await (await fetch(`${base}/api/admin/user/${inviter.id}`, { headers: { Cookie: `session=${staff.token}` } })).json();
    assert.equal(detail.invites.override, 7);
    assert.equal(detail.invites.allowance, 7);
    assert.equal(detail.canEditInvites, true);
    assert.equal(detail.invites.remaining, 7 - detail.invites.used);
    assert.equal((await setAllowance(null)).status, 204);
    const reset = await (await fetch(`${base}/api/admin/user/${inviter.id}`, { headers: { Cookie: `session=${staff.token}` } })).json();
    assert.equal(reset.invites.allowance, 2);
    const invitedDetail = await (await fetch(`${base}/api/admin/user/${invitee.id}`, { headers: { Cookie: `session=${staff.token}` } })).json();
    assert.equal(invitedDetail.invites.invitedBy.handle, "inviter");
    const { rows: [logged] } = await query("SELECT count(*)::int AS n FROM moderation_activity WHERE action = 'setInviteAllowance'");
    assert.equal(logged.n, 2);

    await query("DELETE FROM users WHERE id = $1", [invitee.id]);
    const afterDelete = await (await call(inviter.token, "/api/invites")).json();
    const gone = afterDelete.invites.find((invite) => invite.code === code);
    assert.equal(gone.status, "redeemed");
    assert.equal(gone.redeemedBy, null);

    const staffCall = (path, method = "GET", body, token = staff.token) => fetch(base + path, {
      method,
      headers: { Cookie: `session=${token}`, Origin: "http://localhost:3200", "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const listedFeatures = await (await staffCall("/api/admin/features")).json();
    assert.ok(listedFeatures.features.map((feature) => feature.id).includes("invites"));
    assert.equal((await staffCall("/api/admin/features", "GET", undefined, inviter.token)).status, 403);
    const before = await (await staffCall("/api/admin/features/invites")).json();
    assert.deepEqual(before, { allowance: 2, standard: 2, changed: false, customUsers: 0, followingUsers: before.followingUsers, canEdit: true });
    assert.ok(before.followingUsers >= 2);

    assert.equal((await staffCall("/api/admin/features/invites", "PUT", { allowance: 9 }, inviter.token)).status, 403);
    assert.equal((await staffCall("/api/admin/features/invites", "PUT", { allowance: -1 })).status, 400);
    assert.equal((await staffCall("/api/admin/features/invites", "PUT", { allowance: 1001 })).status, 400);
    assert.equal((await staffCall("/api/admin/features/invites", "PUT", { allowance: 2.5 })).status, 400);
    assert.equal((await staffCall("/api/admin/features/invites", "PUT", {})).status, 400);

    const custom = await member("custom", true);
    assert.equal((await staffCall(`/api/admin/users/${custom.id}/invites`, "PATCH", { allowance: 1 })).status, 204);
    const raised = await staffCall("/api/admin/features/invites", "PUT", { allowance: 5 });
    assert.equal(raised.status, 200);
    const raisedBody = await raised.json();
    assert.equal(raisedBody.allowance, 5);
    assert.equal(raisedBody.changed, true);
    assert.equal(raisedBody.customUsers, 1);
    const shared = await (await call(inviter.token, "/api/invites")).json();
    assert.equal(shared.allowance, 5, "everyone without a custom allowance follows the new default");
    assert.equal((await (await call(custom.token, "/api/invites")).json()).allowance, 1, "a custom allowance keeps its own count");
    const sharedDetail = await (await staffCall(`/api/admin/user/${inviter.id}`)).json();
    assert.equal(sharedDetail.invites.allowance, 5);
    assert.equal(sharedDetail.invites.override, null);

    for (let sent = shared.used; sent < 5; sent += 1)
      assert.equal((await call(inviter.token, "/api/invites", "POST")).status, 201);
    assert.equal((await call(inviter.token, "/api/invites", "POST")).status, 409);

    const lowered = await (await staffCall("/api/admin/features/invites", "PUT", { allowance: 0 })).json();
    assert.equal(lowered.allowance, 0);
    assert.equal((await (await call(inviter.token, "/api/invites")).json()).remaining, 0);
    const restored = await (await staffCall("/api/admin/features/invites", "PUT", { allowance: null })).json();
    assert.deepEqual([restored.allowance, restored.changed], [2, false]);
    assert.equal((await staffCall("/api/admin/features/invites", "PUT", { allowance: null })).status, 200);
    const { rows: [defaults] } = await query("SELECT count(*)::int AS n FROM moderation_activity WHERE action = 'setDefaultInviteAllowance'");
    assert.equal(defaults.n, 3, "unchanged saves are not logged");

    await query("UPDATE users SET invite_allowance = 20 WHERE id = $1", [inviter.id]);
    const selfInvite = await (await call(inviter.token, "/api/invites", "POST")).json();
    await query("UPDATE users SET approved_at = NULL WHERE id = $1", [inviter.id]);
    assert.equal(
      (await call(inviter.token, "/api/invites/redeem", "POST", { code: selfInvite.code })).status,
      400,
    );
  } finally {
    await new Promise((resolve) => (server ? server.close(resolve) : resolve()));
    await database?.pool.end();
    await connection.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
    await connection.end();
  }
});
