import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { promisify } from "node:util";
import test from "node:test";
import { config } from "dotenv";
import pg from "pg";

config({ path: new URL("../.env", import.meta.url), quiet: true });

test("migrations that drizzle would silently skip make the runner fail", { timeout: 60000 }, async () => {
  const admin = new pg.Pool({ connectionString: process.env.DATABASE_URL });
  const name = `ysocial_order_test_${randomUUID().replaceAll("-", "")}`;
  const url = new URL(process.env.DATABASE_URL);
  url.pathname = `/${name}`;
  try {
    await admin.query(`CREATE DATABASE ${name}`);
    const env = { ...process.env, NODE_ENV: "test", DATABASE_URL: url.href };
    const run = () => promisify(execFile)(process.execPath, ["src/db/migrate.ts"], {
      cwd: new URL("..", import.meta.url), env, timeout: 30000,
    });
    await run();
    await run();

    const database = new pg.Pool({ connectionString: url.href });
    try {
      const { rows } = await database.query(
        "SELECT id FROM drizzle.__drizzle_migrations ORDER BY id DESC OFFSET 5 LIMIT 1",
      );
      await database.query("DELETE FROM drizzle.__drizzle_migrations WHERE id = $1", [rows[0].id]);
      await assert.rejects(run(), (error) => {
        assert.match(error.stderr, /1 migrations were never applied but are older than the newest applied one/);
        return true;
      });
    } finally {
      await database.end();
    }
  } finally {
    await admin.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
    await admin.end();
  }
});
