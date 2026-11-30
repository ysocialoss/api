import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { config } from "dotenv";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";

config({ path: new URL("../.env", import.meta.url), quiet: true });

test("drafts keep text, gif, poll and images, expire after a year and stay private", async (t) => {
  const connection = new pg.Pool({ connectionString: process.env.DATABASE_URL });
  const name = `ysocial_drafts_test_${randomUUID().replaceAll("-", "")}`;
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
      KLIPY_API_KEY: "test-klipy-key",
    });
    database = await import("../src/db/index.ts");
    const { app } = await import("../src/app.ts");
    const { hash } = await import("../src/auth/secrets.ts");
    const { runRetention } = await import("../src/retention.ts");
    const { readGifSelection } = await import("../src/storage/klipy.ts");
    await migrate(database.db, { migrationsFolder: fileURLToPath(new URL("../drizzle", import.meta.url)) });
    const query = (text, values) => database.pool.query(text, values);

    async function account(handle) {
      const { rows: [user] } = await query(
        "INSERT INTO users (handle, role, approved_at) VALUES ($1, 'user', now()) RETURNING id", [handle]);
      const { rows: [identity] } = await query(
        "INSERT INTO auth_identities (issuer, subject, user_id) VALUES ('https://test.invalid', $1, $2) RETURNING id",
        [handle, user.id]);
      const token = randomUUID();
      await query(
        "INSERT INTO auth_sessions (token_hash, identity_id, encrypted_tokens, refresh_after, expires_at) VALUES ($1, $2, 'unused', now() + interval '1 day', now() + interval '2 days')",
        [hash(token), identity.id]);
      return { id: user.id, cookie: `session=${token}` };
    }
    const image = async (user, hours = 1) => (await query(
      "INSERT INTO post_images (uploader_id, object_key, expires_at) VALUES ($1, $2, now() + make_interval(hours => $3)) RETURNING id",
      [user.id, `post-images/${randomUUID()}.avif`, hours])).rows[0].id;
    const imageRow = async (id) => (await query("SELECT * FROM post_images WHERE id = $1", [id])).rows[0];
    const alice = await account("alice");
    const bob = await account("bob");
    server = app.listen(0, "127.0.0.1");
    await once(server, "listening");
    const base = `http://127.0.0.1:${server.address().port}`;
    const call = (who, method, path, body) => fetch(base + path, {
      method,
      headers: { Origin: "http://localhost:3000", Cookie: who.cookie, "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const gif = {
      url: "https://static.klipy.com/ii/a.webp",
      previewUrl: "https://static.klipy.com/ii/a-sm.gif",
      title: "wave",
      width: 120,
      height: 80,
    };

    const first = await image(alice);
    const second = await image(alice);
    let response = await call(alice, "POST", "/api/drafts", {
      content: "half written",
      gif,
      poll: { title: "Which?", options: ["a", ""], anonymous: true },
      imageIds: [first, second],
    });
    assert.equal(response.status, 201);
    const draft = await response.json();
    assert.equal(draft.content, "half written");
    assert.deepEqual(draft.imageIds, [first, second]);
    assert.deepEqual(draft.poll, { title: "Which?", options: ["a", ""], anonymous: true });
    assert.equal(readGifSelection(draft.gif.token, alice.id).gif.url, gif.url);
    assert.equal(draft.gif.previewUrl, gif.previewUrl);
    const lifetime = new Date(draft.expiresAt).getTime() - new Date(draft.updatedAt).getTime();
    assert.equal(lifetime, 365 * 24 * 60 * 60 * 1000);
    assert.equal((await imageRow(first)).draft_id, draft.id);
    assert.ok(new Date((await imageRow(first)).expires_at).getTime() > Date.now() + 360 * 24 * 60 * 60 * 1000);

    response = await call(alice, "GET", "/api/drafts");
    assert.deepEqual((await response.json()).drafts.map(({ id }) => id), [draft.id]);
    assert.deepEqual(await (await call(bob, "GET", "/api/drafts")).json(), { drafts: [] });
    assert.equal((await call(bob, "PUT", `/api/drafts/${draft.id}`, { content: "mine now" })).status, 404);
    assert.equal((await call(bob, "DELETE", `/api/drafts/${draft.id}`)).status, 204);
    assert.equal((await call(alice, "GET", "/api/drafts").then((r) => r.json())).drafts.length, 1);

    assert.equal((await call(alice, "POST", "/api/drafts", { content: "  " })).status, 400);
    assert.equal((await call(alice, "POST", "/api/drafts", { content: "x", gif: { ...gif, url: "https://example.com/a.gif" } })).status, 400);
    assert.equal((await call(alice, "POST", "/api/drafts", { content: "x".repeat(2001) })).status, 400);
    const foreign = await image(bob);
    assert.equal((await call(alice, "POST", "/api/drafts", { content: "x", imageIds: [foreign] })).status, 400);
    assert.equal((await call(alice, "POST", "/api/drafts", { content: "x", imageIds: [await image(alice, -1)] })).status, 400);

    const third = await image(alice);
    response = await call(alice, "PUT", `/api/drafts/${draft.id}`, { content: "finished", imageIds: [second, third] });
    assert.equal(response.status, 200);
    const updated = await response.json();
    assert.deepEqual(updated.imageIds, [second, third]);
    assert.equal(updated.gif, null);
    assert.equal(updated.poll, null);
    assert.equal(await imageRow(first), undefined);
    assert.equal((await imageRow(third)).draft_id, draft.id);

    response = await call(alice, "POST", "/api/posts", { content: "published", attachmentIds: [second], clientId: randomUUID() });
    assert.equal(response.status, 201, await response.text());
    assert.equal((await imageRow(second)).draft_id, null);
    assert.ok((await imageRow(second)).post_id);
    assert.deepEqual((await call(alice, "GET", "/api/drafts").then((r) => r.json())).drafts[0].imageIds, [third]);
    assert.equal((await call(alice, "DELETE", `/api/post-images/${third}`)).status, 204);
    assert.ok(await imageRow(third));

    assert.equal((await call(alice, "DELETE", `/api/drafts/${draft.id}`)).status, 204);
    assert.ok(await imageRow(second));
    assert.equal(await imageRow(third), undefined);

    const old = (await (await call(alice, "POST", "/api/drafts", { content: "old", imageIds: [await image(alice)] })).json());
    const fresh = (await (await call(alice, "POST", "/api/drafts", { content: "fresh" })).json());
    await query("UPDATE post_drafts SET updated_at = now() - interval '366 days' WHERE id = $1", [old.id]);
    assert.deepEqual((await call(alice, "GET", "/api/drafts").then((r) => r.json())).drafts.map(({ id }) => id), [fresh.id]);
    const removed = await runRetention();
    assert.equal(removed.post_drafts, 1);
    assert.equal((await query("SELECT count(*)::int AS n FROM post_images WHERE draft_id = $1", [old.id])).rows[0].n, 0);
    assert.equal((await query("SELECT count(*)::int AS n FROM post_drafts")).rows[0].n, 1);

    for (let index = 0; index < 49; index++)
      assert.equal((await call(alice, "POST", "/api/drafts", { content: `draft ${index}` })).status, 201);
    assert.equal((await call(alice, "POST", "/api/drafts", { content: "one too many" })).status, 429);
  } finally {
    server?.close();
    await database?.pool.end();
    await connection.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
    await connection.end();
  }
});
