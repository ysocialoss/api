import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import http from "node:http";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { config } from "dotenv";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";

config({ path: new URL("../.env", import.meta.url), quiet: true });

test("posts translate through the configured service with caching, limits and visibility", async () => {
  const admin = new pg.Pool({ connectionString: process.env.DATABASE_URL });
  const name = `ysocial_translate_${randomUUID().replaceAll("-", "")}`;
  const url = new URL(process.env.DATABASE_URL);
  url.pathname = `/${name}`;
  const calls = [];
  let mode = "ok";
  const fake = http.createServer((req, res) => {
    let raw = "";
    req.on("data", (chunk) => { raw += chunk; });
    req.on("end", () => {
      const body = JSON.parse(raw);
      calls.push({ path: req.url, body });
      if (mode === "redirect") {
        res.writeHead(302, { Location: "http://127.0.0.1:1/" }).end();
        return;
      }
      if (mode === "down") {
        res.writeHead(500).end("boom");
        return;
      }
      if (body.target === "xx") {
        res.writeHead(400, { "Content-Type": "application/json" }).end(JSON.stringify({ error: "xx is not supported" }));
        return;
      }
      const source = body.q.startsWith("Hello") ? "en" : "de";
      res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({
        translatedText: source === body.target ? body.q : `[${body.target}] ${body.q}`,
        detectedLanguage: { confidence: 90, language: source },
      }));
    });
  });
  fake.listen(0, "127.0.0.1");
  await once(fake, "listening");
  let database;
  let server;
  try {
    await admin.query(`CREATE DATABASE ${name}`);
    Object.assign(process.env, {
      DATABASE_URL: url.href, NODE_ENV: "test", TRANSLATE_URL: `http://127.0.0.1:${fake.address().port}`,
    });
    database = await import("../src/db/index.ts");
    const { app } = await import("../src/app.ts");
    const { env } = await import("../src/config.ts");
    const { hash } = await import("../src/auth/secrets.ts");
    await migrate(database.db, { migrationsFolder: fileURLToPath(new URL("../drizzle", import.meta.url)) });
    server = app.listen(0, "127.0.0.1");
    await once(server, "listening");
    const base = `http://127.0.0.1:${server.address().port}`;
    const query = (text, values) => database.pool.query(text, values);
    async function member(handle) {
      const { rows: [user] } = await query("INSERT INTO users (handle, display_name, approved_at) VALUES ($1, $1, now()) RETURNING id", [handle]);
      const { rows: [identity] } = await query(
        "INSERT INTO auth_identities (issuer, subject, user_id) VALUES ('https://test.invalid', $1, $2) RETURNING id", [handle, user.id]);
      const token = randomUUID();
      await query(
        "INSERT INTO auth_sessions (token_hash, identity_id, encrypted_tokens, refresh_after, expires_at) VALUES ($1, $2, 'unused', now() + interval '1 day', now() + interval '2 days')",
        [hash(token), identity.id]);
      return { id: user.id, token };
    }
    const post = async (author, content, extra = "") => (await query(
      `INSERT INTO posts (author_id, content${extra ? ", hidden_at" : ""}) VALUES ($1, $2${extra ? ", now()" : ""}) RETURNING id`, [author.id, content],
    )).rows[0].id;
    const translate = (user, id, body = { target: "en" }) => fetch(`${base}/api/posts/${id}/translate`, {
      method: "POST",
      headers: {
        ...(user ? { Cookie: `session=${user.token}` } : {}), Origin: env.APP_ORIGIN, "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
    });

    const author = await member("tr_author");
    const reader = await member("tr_reader");
    const german = await post(author, "Guten Morgen, wie geht es dir?");

    const me = await (await fetch(`${base}/auth/me`, { headers: { Cookie: `session=${reader.token}` } })).json();
    assert.equal(me.translation, true);

    assert.equal((await translate(null, german)).status, 401);
    assert.equal((await translate(reader, german, { target: "e" })).status, 400);
    assert.equal((await translate(reader, german, { target: "en", extra: 1 })).status, 400);
    assert.equal((await translate(reader, randomUUID())).status, 404);
    assert.equal((await translate(reader, await post(author, "Versteckt", "hidden"))).status, 404);
    assert.equal(calls.length, 0);

    const first = await translate(reader, german, { target: "EN-us" });
    assert.equal(first.status, 200);
    assert.deepEqual(await first.json(), {
      text: "[en] Guten Morgen, wie geht es dir?", source: "de", target: "en", translated: true,
    });
    assert.deepEqual(calls[0].body, { q: "Guten Morgen, wie geht es dir?", source: "auto", target: "en", format: "text" });
    assert.equal(calls[0].path, "/translate");
    await translate(author, german);
    assert.equal(calls.length, 1);

    const english = await (await translate(reader, await post(author, "Hello there"))).json();
    assert.equal(english.translated, false);
    assert.equal(english.source, "en");

    assert.equal((await translate(reader, german, { target: "xx" })).status, 422);

    mode = "down";
    const failed = await translate(reader, await post(author, "Noch ein Beitrag"));
    assert.equal(failed.status, 502);
    assert.equal((await failed.json()).error, "translate_unavailable");
    mode = "redirect";
    assert.equal((await translate(reader, await post(author, "Und noch einer"))).status, 502);
    mode = "ok";

    const flooder = await member("tr_flooder");
    let status = 200;
    for (let count = 0; count < 41 && status === 200; count += 1) {
      status = (await translate(flooder, await post(author, `Satz Nummer ${count}`))).status;
    }
    assert.equal(status, 429);
    assert.equal((await translate(flooder, german)).status, 200);
  } finally {
    await new Promise((resolve) => (server ? server.close(resolve) : resolve()));
    await new Promise((resolve) => fake.close(resolve));
    await database?.pool.end();
    await admin.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
    await admin.end();
  }
});
