import { env } from "@gedflow/env/server";
import { createClient } from "@libsql/client";
import { drizzle } from "drizzle-orm/libsql";
import { serializeClient } from './serialized-client';

import * as schema from "./schema";

const client = serializeClient(createClient({
  url: env.DATABASE_URL,
}));
// Account/tree deletion relies on the schema's cascading ownership constraints.
await client.execute('PRAGMA foreign_keys=ON');

// LibSQL transaction callbacks otherwise overlap ordinary Session/Auth queries
// on separate SQLite connections and can fail with SQLITE_BUSY.
export const db = drizzle({ client, schema });
