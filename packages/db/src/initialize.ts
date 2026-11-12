import type { Client } from '@libsql/client';
import { fileURLToPath } from 'node:url';
import { drizzle } from 'drizzle-orm/libsql';
import { migrate } from 'drizzle-orm/libsql/migrator';

/** Bootstrap empty local databases only; existing schemas are migrated explicitly. */
export async function initializeLocalDatabase(
  client: Client,
  databaseUrl: string,
  migrationsFolder = fileURLToPath(new URL('./migrations/', import.meta.url)),
): Promise<boolean> {
  if (!databaseUrl.startsWith('file:')) return false;

  const tables = await client.execute(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name != '__drizzle_migrations' LIMIT 1",
  );
  if (tables.rows.length) return false;

  // The migrator applies the checked-in SQL and records its journal in a transaction.
  // Fail startup if initialization fails, before the server accepts requests.
  await migrate(drizzle(client), { migrationsFolder });
  return true;
}
