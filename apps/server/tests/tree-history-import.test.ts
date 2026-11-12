import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const directory = mkdtempSync(join(tmpdir(), "gedflow-history-import-test-"));
process.env.DATABASE_URL = `file:${join(directory, "test.db").replaceAll("\\", "/")}`;
process.env.BETTER_AUTH_SECRET = "test-only-secret-never-used-outside-tests-123456";
process.env.BETTER_AUTH_URL = "http://localhost:3000";
process.env.CORS_ORIGIN = "http://localhost:3001";
process.env.NODE_ENV = "test";

const { db } = await import("@gedflow/db");
const { user } = await import("@gedflow/db/schema/auth");
const { appRouter } = await import("@gedflow/api/routers/index");
const clientDb = (db as any).$client;
const caller = appRouter.createCaller({ auth: null, session: { user: { id: "alice" } } } as any);
const document = (name: string) => ({
  format: "gedflow" as const,
  version: 3 as const,
  tree: { title: "Import test" },
  people: [{ id: "p1", gender: "U" as const, names: [{ type: "birth", value: name }], notes: [], events: [], residences: [], media: [], rawData: {} }],
  relationships: [],
  images: [],
});

beforeAll(async () => {
  for (const file of ["0000_jazzy_the_twelve.sql", "0001_session_layout_cache.sql", "0002_mcp_tokens_and_tree_revision.sql", "0003_tree_history.sql", "0004_history_objects.sql", "0005_username_auth.sql"]) {
    await clientDb.executeMultiple(readFileSync(new URL(`../../../packages/db/src/migrations/${file}`, import.meta.url), "utf8"));
  }
  await clientDb.execute("PRAGMA foreign_keys=ON");
  await db.insert(user).values({ id: "alice", name: "Alice", email: "alice@example.test" });
});

afterAll(async () => {
  clientDb.close();
  try { rmSync(directory, { recursive: true, force: true }); }
  catch (error) {
    if (!["EBUSY", "EPERM"].includes((error as NodeJS.ErrnoException).code || "")) throw error;
  }
});

describe("GedFlow history import", () => {
  test("round-trips revisions, snapshots, and details through the tree API", async () => {
    const source = await caller.tree.create({ title: "Source tree", sourceFormat: "native", data: document("Before") as any });
    await caller.tree.update({ id: source.id, expectedRevision: 0, title: "Source tree renamed", data: document("After") as any });
    const archive = await caller.tree.historyExport({ treeId: source.id });
    expect(archive.entries).toHaveLength(2);

    const target = await caller.tree.create({ title: "Imported tree", sourceFormat: "native", data: document("After") as any });
    await caller.tree.historyImport({ treeId: target.id, archive });

    const history = await caller.tree.history({ treeId: target.id });
    expect(history.entries.map(entry => entry.operation)).toEqual(["update_tree", "create_tree", "create_tree"]);
    expect(history.currentRevision).toBe(2);
    const importedRevision = await caller.tree.historyDetail({ treeId: target.id, revision: 2 });
    expect(importedRevision.differences).toContainEqual(expect.objectContaining({
      entity: "people", label: "After", field: "names",
      before: [{ type: "birth", value: "Before" }], after: [{ type: "birth", value: "After" }],
    }));
  });
});
