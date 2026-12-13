import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { config } from "dotenv";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";

config({ path: new URL("../.env", import.meta.url), quiet: true });

const png = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex");

test("identity avatars are served from the same origin, only for the user's own provider picture", async () => {
  const connection = new pg.Pool({ connectionString: process.env.DATABASE_URL });
  const name = `ysocial_identity_avatar_test_${randomUUID().replaceAll("-", "")}`;
  const url = new URL(process.env.DATABASE_URL);
  url.pathname = `/${name}`;
  const realFetch = globalThis.fetch;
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
    await migrate(database.db, { migrationsFolder: fileURLToPath(new URL("../drizzle", import.meta.url)) });

    async function person(handle, picture, extra = "") {
      const { rows: [user] } = await database.pool.query(
        `INSERT INTO users (handle, approved_at${extra ? `, ${extra}` : ""}) VALUES ($1, now()${extra ? ", $2" : ""}) RETURNING id`,
        extra ? [handle, extra === "identity_avatar_hidden" ? true : "avatars/00000000-0000-4000-8000-000000000000.png"] : [handle]);
      await database.pool.query(
        "INSERT INTO auth_identities (issuer, subject, user_id, picture) VALUES ('https://test.invalid', $1, $2, $3)",
        [handle, user.id, picture]);
      return user.id;
    }
    const alice = await person("alice", "https://avatars.example.test/alice.png");
    const hidden = await person("hidden", "https://avatars.example.test/hidden.png", "identity_avatar_hidden");
    const uploaded = await person("uploaded", "https://avatars.example.test/uploaded.png", "avatar_key");
    const plain = await person("plain", "http://avatars.example.test/plain.png");
    const broken = await person("broken", "https://avatars.example.test/broken.png");
    const html = await person("html", "https://avatars.example.test/page.html");

    const requested = [];
    globalThis.fetch = async (input, init) => {
      const target = String(input);
      if (target.startsWith("http://127.0.0.1")) return realFetch(input, init);
      requested.push(target);
      assert.equal(init.redirect, "error");
      if (target.endsWith("broken.png")) return new Response("gone", { status: 500 });
      if (target.endsWith("page.html")) return new Response("<p>hi</p>", { headers: { "Content-Type": "text/html" } });
      return new Response(png, { headers: { "Content-Type": "image/png" } });
    };
    server = app.listen(0, "127.0.0.1");
    await once(server, "listening");
    const base = `http://127.0.0.1:${server.address().port}`;
    const get = (id) => globalThis.fetch(`${base}/api/avatars/identity/${id}`);

    const ok = await get(alice);
    assert.equal(ok.status, 200);
    assert.equal(ok.headers.get("content-type"), "image/png");
    assert.equal(ok.headers.get("cross-origin-resource-policy"), "same-origin");
    assert.deepEqual(Buffer.from(await ok.arrayBuffer()), png);
    assert.deepEqual(requested, ["https://avatars.example.test/alice.png"]);

    for (const id of [hidden, uploaded, plain, randomUUID(), "not-a-uuid"]) assert.equal((await get(id)).status, 404, id);
    assert.equal((await get(broken)).status, 502);
    assert.equal((await get(html)).status, 502);
    assert.equal(requested.length, 3);
  } finally {
    globalThis.fetch = realFetch;
    if (server) {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    }
    await database?.pool.end();
    await connection.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
    await connection.end();
  }
});
