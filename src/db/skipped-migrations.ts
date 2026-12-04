import { readMigrationFiles } from "drizzle-orm/migrator";
import type { Pool, PoolClient } from "pg";

export async function skippedMigrations(client: Pool | PoolClient, migrationsFolder: string) {
  const present = await client.query("SELECT to_regclass('drizzle.__drizzle_migrations') AS name");
  if (!present.rows[0].name) return [];
  const { rows } = await client.query<{ hash: string; created_at: string }>(
    "SELECT hash, created_at FROM drizzle.__drizzle_migrations",
  );
  const applied = new Set(rows.map((row) => row.hash));
  const latest = Math.max(0, ...rows.map((row) => Number(row.created_at)));
  return readMigrationFiles({ migrationsFolder })
    .filter((migration) => !applied.has(migration.hash) && migration.folderMillis <= latest)
    .map((migration) => migration.folderMillis);
}
