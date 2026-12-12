import { pool } from "./db/index.ts";

export const VOICE_CHAT_SWEEP_LOCK = 7_001_080;
export const DM_CALL_SWEEP_LOCK = 7_001_081;

// Advisory locks belong to a session, so lock and unlock must run on this one client.
export async function withSweepLock(key: number, run: () => Promise<void>) {
  const client = await pool.connect();
  let healthy = true;
  try {
    const { rows } = await client.query<{ locked: boolean }>("SELECT pg_try_advisory_lock($1) AS locked", [key]);
    if (!rows[0]?.locked) return false;
    try {
      await run();
    } finally {
      await client.query("SELECT pg_advisory_unlock($1)", [key]).catch(() => {
        healthy = false;
      });
    }
    return true;
  } catch (error) {
    healthy = false;
    throw error;
  } finally {
    client.release(!healthy);
  }
}
