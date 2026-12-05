import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { config } from "dotenv";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";
import sharp from "sharp";

config({ path: new URL("../.env", import.meta.url), quiet: true });

test("images stored before blurhashes existed get their size and blurhash from the backfill", async () => {
  const connection = new pg.Pool({ connectionString: process.env.DATABASE_URL });
  const name = `ysocial_blurhash_test_${randomUUID().replaceAll("-", "")}`;
  const url = new URL(process.env.DATABASE_URL);
  url.pathname = `/${name}`;
  let database;
  try {
    await connection.query(`CREATE DATABASE ${name}`);
    Object.assign(process.env, {
      DATABASE_URL: url.href,
      NODE_ENV: "development",
      SESSION_ENCRYPTION_KEY: "a".repeat(64),
    });
    database = await import("../src/db/index.ts");
    const { describeNextImage } = await import("../src/storage/image-metadata-backfill.ts");
    await migrate(database.db, { migrationsFolder: fileURLToPath(new URL("../drizzle", import.meta.url)) });
    const query = (text, values) => database.pool.query(text, values);
    const { rows: [user] } = await query("INSERT INTO users (handle, approved_at) VALUES ('photographer', now()) RETURNING id");
    const picture = (width, height, colour) =>
      sharp({ create: { width, height, channels: 3, background: colour } }).png().toBuffer();
    const insert = async (data, extra = "") => {
      const { rows: [row] } = await query(
        `INSERT INTO post_images (uploader_id, data, expires_at ${extra ? ", width, height, blurhash" : ""})
         VALUES ($1, $2, now() + interval '1 day' ${extra ? ", 10, 10, 'LEHV6nWB2yk8pyo0adR*.7kCMdnj'" : ""}) RETURNING id`,
        [user.id, data],
      );
      return row.id;
    };
    const wide = await insert(await picture(64, 32, "#d33"));
    const tall = await insert(await picture(20, 40, "#3d3"));
    const broken = await insert(Buffer.from("not an image"));
    const done = await insert(await picture(8, 8, "#00f"), "keep");

    const outcomes = [];
    let after;
    for (;;) {
      const step = await describeNextImage(after);
      if (!step) break;
      after = step.id;
      outcomes.push(step.outcome);
    }
    assert.deepEqual(outcomes.toSorted(), ["failed", "updated", "updated"]);

    const read = async (id) => (await query("SELECT width, height, blurhash FROM post_images WHERE id = $1", [id])).rows[0];
    const first = await read(wide);
    assert.deepEqual([first.width, first.height], [64, 32]);
    assert.match(first.blurhash, /^[0-9A-Za-z#$%*+,\-.:;=?@[\]^_{|}~]{6,40}$/);
    const second = await read(tall);
    assert.deepEqual([second.width, second.height], [20, 40]);
    assert.deepEqual(await read(broken), { width: null, height: null, blurhash: null });
    assert.deepEqual(await read(done), { width: 10, height: 10, blurhash: "LEHV6nWB2yk8pyo0adR*.7kCMdnj" });

    assert.deepEqual(await describeNextImage(), { id: broken, outcome: "failed" }, "only the broken image is left to retry");
  } finally {
    await database?.pool.end();
    await connection.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
    await connection.end();
  }
});
