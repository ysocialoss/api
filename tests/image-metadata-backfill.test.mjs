import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { config } from "dotenv";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";
import sharp from "sharp";

config({ path: new URL("../.env", import.meta.url), quiet: true });

test("older images without dimensions or a blurhash get them in the background pass", async () => {
  const admin = new pg.Pool({ connectionString: process.env.DATABASE_URL });
  const name = `ysocial_image_backfill_${randomUUID().replaceAll("-", "")}`;
  const url = new URL(process.env.DATABASE_URL);
  url.pathname = `/${name}`;
  let database;
  try {
    await admin.query(`CREATE DATABASE ${name}`);
    Object.assign(process.env, { DATABASE_URL: url.href, NODE_ENV: "test" });
    database = await import("../src/db/index.ts");
    const { backfillImageMetadata, countImagesWithoutMetadata } = await import("../src/storage/image-metadata-backfill.ts");
    await migrate(database.db, { migrationsFolder: fileURLToPath(new URL("../drizzle", import.meta.url)) });
    const query = (text, values) => database.pool.query(text, values);
    const { rows: [user] } = await query("INSERT INTO users (handle, approved_at) VALUES ('backfill_user', now()) RETURNING id");
    const png = await sharp({ create: { width: 40, height: 20, channels: 3, background: "#d04e0b" } }).png().toBuffer();
    const insert = async (data) => (await query(
      "INSERT INTO post_images (uploader_id, data, expires_at) VALUES ($1, $2, now() + interval '1 day') RETURNING id", [user.id, data],
    )).rows[0].id;
    const good = await insert(png);
    const second = await insert(png);
    const broken = await insert(Buffer.from("not an image"));

    assert.equal(await countImagesWithoutMetadata(), 3);
    assert.deepEqual(await backfillImageMetadata(), { updated: 2, failed: 1 });
    const { rows } = await query("SELECT id, width, height, blurhash FROM post_images");
    for (const id of [good, second]) {
      const row = rows.find((entry) => entry.id === id);
      assert.deepEqual([row.width, row.height], [40, 20]);
      assert.ok(row.blurhash.length >= 6);
    }
    assert.equal(rows.find((entry) => entry.id === broken).blurhash, null);
    assert.equal(await countImagesWithoutMetadata(), 1);
  } finally {
    await database?.pool.end();
    await admin.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
    await admin.end();
  }
});
