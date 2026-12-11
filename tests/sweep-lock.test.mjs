import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { config } from "dotenv";
import pg from "pg";

config({ path: new URL("../.env", import.meta.url), quiet: true });

test("only one holder runs a sweep, and a failed sweep frees the lock", async () => {
  const admin = new pg.Pool({ connectionString: process.env.DATABASE_URL });
  const name = `ysocial_sweep_lock_${randomUUID().replaceAll("-", "")}`;
  const url = new URL(process.env.DATABASE_URL);
  url.pathname = `/${name}`;
  let database;
  const other = new pg.Client({ connectionString: url.href });
  try {
    await admin.query(`CREATE DATABASE ${name}`);
    Object.assign(process.env, { DATABASE_URL: url.href, NODE_ENV: "test" });
    database = await import("../src/db/index.ts");
    const { withSweepLock, VOICE_CHAT_SWEEP_LOCK, DM_CALL_SWEEP_LOCK } = await import("../src/sweep-lock.ts");
    assert.notEqual(VOICE_CHAT_SWEEP_LOCK, DM_CALL_SWEEP_LOCK);

    await other.connect();
    await other.query("SELECT pg_advisory_lock($1)", [VOICE_CHAT_SWEEP_LOCK]);
    let runs = 0;
    const sweep = async () => {
      runs += 1;
    };
    assert.equal(await withSweepLock(VOICE_CHAT_SWEEP_LOCK, sweep), false);
    assert.equal(runs, 0);
    assert.equal(await withSweepLock(DM_CALL_SWEEP_LOCK, sweep), true);
    assert.equal(runs, 1);

    await other.end();
    assert.equal(await withSweepLock(VOICE_CHAT_SWEEP_LOCK, sweep), true);
    assert.equal(runs, 2);

    let inside = false;
    const overlapping = await Promise.all([
      withSweepLock(VOICE_CHAT_SWEEP_LOCK, async () => {
        inside = true;
        await new Promise((resolve) => setTimeout(resolve, 100));
        inside = false;
      }),
      new Promise((resolve) => setTimeout(resolve, 20)).then(() => {
        assert.equal(inside, true);
        return withSweepLock(VOICE_CHAT_SWEEP_LOCK, sweep);
      }),
    ]);
    assert.deepEqual(overlapping, [true, false]);

    await assert.rejects(withSweepLock(VOICE_CHAT_SWEEP_LOCK, async () => {
      throw new Error("sweep failed");
    }), /sweep failed/);
    assert.equal(await withSweepLock(VOICE_CHAT_SWEEP_LOCK, sweep), true);
    assert.equal(runs, 3);
  } finally {
    await other.end().catch(() => undefined);
    await database?.pool.end().catch(() => undefined);
    await admin.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`).catch(() => undefined);
    await admin.end();
  }
});
