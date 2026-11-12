import { env } from "@gedflow/env/server";
import { createClient } from "@libsql/client";
import { drizzle } from "drizzle-orm/libsql";

import * as schema from "./schema";

const client = createClient({
  url: env.DATABASE_URL,
});
// Account/tree deletion relies on the schema's cascading ownership constraints.
await client.execute('PRAGMA foreign_keys=ON');

export const db = drizzle({ client, schema });
