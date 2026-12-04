import { migrate } from "drizzle-orm/node-postgres/migrator";
import { fileURLToPath } from "node:url";
import { createDatabase, pool } from "./index.ts";
import { skippedMigrations } from "./skipped-migrations.ts";

const MIGRATION_LOCK = 7_001_000;
const lock = await pool.connect();
try {
  await lock.query("SELECT pg_advisory_lock($1)", [MIGRATION_LOCK]);
  const migrationsFolder = fileURLToPath(new URL("../../drizzle", import.meta.url));
  const skipped = await skippedMigrations(lock, migrationsFolder);
  if (skipped.length > 0) {
    throw new Error(
      `${skipped.length} migrations were never applied but are older than the newest applied one, so drizzle would silently skip them (journal timestamps ${skipped.join(", ")})`,
    );
  }
  await migrate(createDatabase(lock), { migrationsFolder });
  console.info("Migrations applied");
} catch (error) {
  console.error("Migration failed", error);
  process.exitCode = 1;
} finally {
  lock.release(true);
  await pool.end();
}
