import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import express from "express";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const directory = mkdtempSync(join(tmpdir(), "gedflow-mcp-test-"));
process.env.DATABASE_URL = `file:${join(directory, "test.db").replaceAll("\\", "/")}`;
process.env.BETTER_AUTH_SECRET = "test-only-secret-never-used-outside-tests-123456";
process.env.BETTER_AUTH_URL = "http://localhost:3000";
process.env.CORS_ORIGIN = "http://localhost:3001";
process.env.NODE_ENV = "test";

const { db } = await import("@gedflow/db");
const { user } = await import("@gedflow/db/schema/auth");
const tokens = await import("@gedflow/api/services/mcp-tokens");
const { appRouter } = await import("@gedflow/api/routers/index");
const { attachMcpServer } = await import("../src/mcp-server");
const clientDb = (db as any).$client;
let http: ReturnType<express.Express["listen"]>;
let endpoint: string;
const clients: Client[] = [];
const caller = (id: string) => appRouter.createCaller({ auth: null, session: { user: { id } } } as any);
const emptyTree = { format: "gedflow" as const, version: 2 as const, tree: { title: "Private tree" }, people: [], relationships: [], images: [] };

beforeAll(async () => {
  for (const file of ["0000_jazzy_the_twelve.sql", "0001_session_layout_cache.sql", "0002_mcp_tokens_and_tree_revision.sql", "0003_tree_history.sql", "0004_history_objects.sql", "0005_username_auth.sql", "0006_peaceful_betty_brant.sql", "0007_blue_chronomancer.sql", "0008_broken_the_hand.sql"]) {
    await clientDb.executeMultiple(readFileSync(new URL(`../../../packages/db/src/migrations/${file}`, import.meta.url), "utf8"));
  }
  await clientDb.execute("PRAGMA foreign_keys=ON");
  await db.insert(user).values([{ id: "alice", name: "Alice", email: "alice@example.test" }, { id: "bob", name: "Bob", email: "bob@example.test" }]);
  const app = express(); attachMcpServer(app);
  http = app.listen(0, "127.0.0.1");
  await new Promise<void>(resolve => http.once("listening", () => resolve()));
  endpoint = `http://127.0.0.1:${(http.address() as any).port}/mcp`;
});

afterAll(async () => {
  for (const client of clients) await client.close();
  if (http) await new Promise<void>(resolve => http.close(() => resolve()));
  clientDb.close();
  try { rmSync(directory,{recursive:true,force:true}); }
  catch(error) {
    // libsql can retain Windows transaction handles until process exit.
    // These isolated fake-data files live in the OS temporary directory.
    if(!["EBUSY","EPERM"].includes((error as NodeJS.ErrnoException).code||""))throw error;
  }
});

async function connect(secret: string) {
  const client = new Client({ name: "gedflow-integration-test", version: "1.0.0" });
  await client.connect(new StreamableHTTPClientTransport(new URL(endpoint), { requestInit: { headers: { Authorization: `Bearer ${secret}` } } }));
  clients.push(client); return client;
}
async function call(client: Client, name: string, args: Record<string, unknown> = {}) {
  const result = await client.callTool({ name, arguments: args });
  expect(result.isError).not.toBe(true);
  return (result.structuredContent as any).result;
}

describe("private MCP tokens and tree editing", () => {
  test("preserves user values that resemble references, JSON primitives and array order", async () => {
    const { storeHistoryStates, loadHistoryStates } = await import("@gedflow/api/services/tree-history-objects");
    const tree = await caller("alice").tree.create({ title: "Value roundtrip", sourceFormat: "native", data: emptyTree });
    const rawData = JSON.parse('{"__proto__":{"label":"ordinary data"},"marker":{"format":"gedflow-history-ref-v1","hash":"user-data"},"values":[null,false,0,"",[3,"user-data"]]}');
    const value = { title: "Roundtrip", document: { ...structuredClone(emptyTree), people: [{ id: "p", gender: "U", names: [], notes: [], events: [], residences: [], media: [], rawData }] } };
    await db.transaction(async tx => {
      const references = await storeHistoryStates(tx, tree.id, [value, value]);
      expect(references[0]).toEqual(references[1]);
      expect((await loadHistoryStates(tx, tree.id, references))[0]).toEqual(value);
      const reverseKeys = { ...value, document: { ...value.document, people: [{ ...value.document.people[0]!, rawData: Object.fromEntries(Object.entries(rawData).reverse()) }] } };
      expect((await storeHistoryStates(tx, tree.id, [reverseKeys]))[0]).toEqual(references[0]);
    });
    expect(({} as any).label).toBeUndefined();
  });

  test("reuses unchanged people and image bytes across revisions and restoration", async () => {
    const image = "data:image/png;base64," + "a".repeat(100_000);
    const document = { ...structuredClone(emptyTree), people: Array.from({ length: 401 }, (_, index) => ({
      id: `p${index}`, gender: "U", names: [{ type: "birth", value: `Person ${index}` }], notes: [], events: [], residences: [], media: [],
      rawData: index === 0 ? { avatar: image, images: [{ src: image }] } : {},
    })), images: [{ id: "image", personId: "p0", src: image }] };
    const tree = await caller("alice").tree.create({ title: "Dedup benchmark", sourceFormat: "native", data: document as any });
    const objectCount = async () => Number((await clientDb.execute({ sql: "select count(*) as n from genealogy_tree_history_object where tree_id=?", args: [tree.id] })).rows[0].n);
    const initialCount = await objectCount();
    let previous = document;
    let legacyBytes = Buffer.byteLength(JSON.stringify({ title: "Dedup benchmark", document }));
    for (let revision = 1; revision <= 12; revision++) {
      const next = structuredClone(previous);
      next.people[0]!.names[0]!.value = `Renamed ${revision}`;
      await caller("alice").tree.update({ id: tree.id, expectedRevision: revision - 1, data: next as any });
      legacyBytes += Buffer.byteLength(JSON.stringify({ title: "Dedup benchmark", document: previous })) + Buffer.byteLength(JSON.stringify({ title: "Dedup benchmark", document: next }));
      previous = next;
    }
    // Each rename adds just the changed person and the revision manifest.
    expect(await objectCount()).toBe(initialCount + 24);
    expect(Number((await clientDb.execute({ sql: "select count(*) as n from genealogy_tree_history_object where tree_id=? and json_extract(data,'$.kind')='string'", args: [tree.id] })).rows[0].n)).toBe(1);
    const bytes = Number((await clientDb.execute({ sql: "select coalesce(sum(length(cast(data as blob))),0) as n from genealogy_tree_history_object where tree_id=?", args: [tree.id] })).rows[0].n)
      + Number((await clientDb.execute({ sql: "select sum(coalesce(length(before_state),0)+length(after_state)) as n from genealogy_tree_history where tree_id=?", args: [tree.id] })).rows[0].n);
    expect(bytes).toBeLessThan(legacyBytes * 0.25);
    console.log("History storage benchmark", JSON.stringify({ people: 401, revisions: 13, legacyBytes, deduplicatedBytes: bytes, reductionPercent: Number((100 * (1 - bytes / legacyBytes)).toFixed(1)) }));
    const beforeRestore = await objectCount();
    await caller("alice").tree.historyApply({ treeId: tree.id, revision: 0, mode: "restore", expectedRevision: 12, requestId: "dedup-restore" });
    expect(await objectCount()).toBe(beforeRestore);
    expect((await caller("alice").tree.get({ id: tree.id }))!.data).toEqual(document);
    await caller("alice").tree.delete({ id: tree.id });
    expect(await objectCount()).toBe(0);
  });

  test("reads legacy snapshots and compacts them atomically and resumably", async () => {
    const { compactTreeHistory, expandTreeHistory } = await import("@gedflow/api/services/tree-history-compaction");
    const tree = await caller("alice").tree.create({ title: "Legacy history", sourceFormat: "native", data: emptyTree });
    const before = { title: "Legacy history", document: structuredClone(emptyTree) };
    const next = structuredClone(emptyTree); next.tree.title = "Edited legacy metadata";
    await caller("alice").tree.update({ id: tree.id, expectedRevision: 0, data: next });
    const after = { title: "Legacy history", document: next };
    await clientDb.execute({ sql: "update genealogy_tree_history set before_state=null,after_state=? where tree_id=? and revision=0", args: [JSON.stringify(before), tree.id] });
    await clientDb.execute({ sql: "update genealogy_tree_history set before_state=?,after_state=? where tree_id=? and revision=1", args: [JSON.stringify(before), JSON.stringify(after), tree.id] });
    const originalDetail = await caller("alice").tree.historyDetail({ treeId: tree.id, revision: 1 });
    const originalPreview = await caller("alice").tree.historyPreview({ treeId: tree.id, revision: 0, mode: "restore" });
    expect((await compactTreeHistory({ treeId: tree.id, limit: 1 })).compacted).toBe(1);
    // A forced backfill failure leaves the legacy entry readable and untouched.
    await clientDb.executeMultiple("CREATE TRIGGER fail_compaction BEFORE UPDATE ON genealogy_tree_history BEGIN SELECT RAISE(ABORT, 'compaction test failure'); END;");
    try {
      await expect(compactTreeHistory({ treeId: tree.id })).rejects.toThrow();
      expect((await caller("alice").tree.historyDetail({ treeId: tree.id, revision: 1 }))).toEqual(originalDetail);
    } finally { await clientDb.execute("DROP TRIGGER fail_compaction"); }
    expect((await compactTreeHistory({ treeId: tree.id, limit: 1 })).compacted).toBe(1);
    expect((await compactTreeHistory({ treeId: tree.id })).compacted).toBe(0);
    expect(await caller("alice").tree.historyDetail({ treeId: tree.id, revision: 1 })).toEqual(originalDetail);
    expect(await caller("alice").tree.historyPreview({ treeId: tree.id, revision: 0, mode: "restore" })).toEqual(originalPreview);
    expect((await expandTreeHistory({ treeId: tree.id })).expanded).toBe(2);
    expect((await expandTreeHistory({ treeId: tree.id })).expanded).toBe(0);
    expect(await caller("alice").tree.historyDetail({ treeId: tree.id, revision: 1 })).toEqual(originalDetail);
    expect((await compactTreeHistory({ treeId: tree.id })).compacted).toBe(2);
    await caller("alice").tree.historyApply({ treeId: tree.id, revision: 0, mode: "restore", expectedRevision: 1, requestId: "legacy-restore" });
    expect((await caller("alice").tree.get({ id: tree.id }))!.data).toEqual(emptyTree);
  });

  test("does not resolve objects from another tree and fails safely on damaged history", async () => {
    const a = await caller("alice").tree.create({ title: "Object A", sourceFormat: "native", data: emptyTree });
    const b = await caller("bob").tree.create({ title: "Object B", sourceFormat: "native", data: emptyTree });
    const row = (await clientDb.execute({ sql: "select after_state from genealogy_tree_history where tree_id=?", args: [a.id] })).rows[0];
    await clientDb.execute({ sql: "update genealogy_tree_history set after_state=? where tree_id=?", args: [row.after_state, b.id] });
    await expect(caller("bob").tree.historyPreview({ treeId: b.id, revision: 0, mode: "restore" })).rejects.toThrow("missing or damaged");
    await clientDb.execute({ sql: "update genealogy_tree_history_object set data='{}' where tree_id=?", args: [a.id] });
    await expect(caller("alice").tree.historyApply({ treeId: a.id, revision: 0, mode: "restore", expectedRevision: 0, requestId: "damaged" })).rejects.toThrow("missing or damaged");
    expect((await caller("alice").tree.get({ id: a.id }))!.revision).toBe(0);
    await caller("alice").tree.delete({ id: a.id });
    await caller("bob").tree.delete({ id: b.id });
  });

  test("records web and MCP history and undoes a field without losing later changes", async () => {
    const tree = await caller("alice").tree.create({ title: "History test", sourceFormat: "native", data: emptyTree });
    const token = await tokens.createMcpToken("alice", { name: "History writer", canWrite: true, expiresAt: null });
    const mcp = await connect(token.token);
    const created = await call(mcp, "create_person", { treeId: tree.id, expectedRevision: 0, requestId: "history-create", name: "Original" });
    const rename = { treeId: tree.id, expectedRevision: 1, requestId: "history-rename", personId: created.person.id, name: "Renamed" };
    await call(mcp, "update_person", rename);
    await call(mcp, "update_person", rename);
    const saved = await caller("alice").tree.get({ id: tree.id });
    const document = structuredClone(saved!.data) as any;
    document.people[0].notes = ["Later independent note"];
    await caller("alice").tree.update({ id: tree.id, expectedRevision: 2, data: document });
    const list = await caller("alice").tree.history({ treeId: tree.id, limit: 2 });
    expect(list.entries.map(entry => entry.revision)).toEqual([3, 2]);
    expect(list.entries[0]!.source).toBe("web");
    expect(list.entries[1]!.source).toBe("mcp");
    expect(list.entries[1]!.actorName).toBe("Alice (History writer)");
    const earlier = await call(mcp, "list_history", { treeId: tree.id, beforeRevision: list.nextCursor });
    expect(earlier.entries.map((entry: any) => entry.revision)).toEqual([1, 0]);
    const detail = await call(mcp, "get_history", { treeId: tree.id, revision: 2 });
    expect(detail.differences.find((difference: any) => difference.field === "names")).toMatchObject({ before: [{ value: "Original", type: "birth" }], after: [{ value: "Renamed", type: "birth" }] });
    const preview = await caller("alice").tree.historyPreview({ treeId: tree.id, revision: 2, mode: "undo" });
    expect(preview.currentRevision).toBe(3);
    const input = { treeId: tree.id, revision: 2, mode: "undo" as const, expectedRevision: 3, requestId: "undo-name" };
    expect((await caller("alice").tree.historyApply(input)).revision).toBe(4);
    expect((await caller("alice").tree.historyApply(input)).revision).toBe(4);
    const undone = (await caller("alice").tree.get({ id: tree.id }))!.data as any;
    expect(undone.people[0].names[0].value).toBe("Original");
    expect(undone.people[0].notes).toEqual(["Later independent note"]);
    const normalized = await clientDb.execute({ sql: "select original from genealogy_person_name where person_id=?", args: [`${tree.id}:person:${created.person.id}`] });
    expect(normalized.rows[0].original).toBe("Original");
    expect((await caller("alice").tree.historyDetail({ treeId: tree.id, revision: 4 })).operation).toBe("undo_change");
    // Undo itself is reversible and all previous revisions remain available.
    await caller("alice").tree.historyApply({ treeId: tree.id, revision: 4, mode: "undo", expectedRevision: 4, requestId: "redo-name" });
    expect(((await caller("alice").tree.get({ id: tree.id }))!.data as any).people[0].names[0].value).toBe("Renamed");
  });

  test("rejects overlapping undo, stale previews and unauthorized history access", async () => {
    const tree = await caller("alice").tree.create({ title: "Conflicts", sourceFormat: "native", data: emptyTree });
    const p = await caller("alice").tree.createPerson({ treeId: tree.id, expectedRevision: 0, requestId: "p", name: "First" });
    await caller("alice").tree.updatePerson({ treeId: tree.id, expectedRevision: 1, requestId: "n1", personId: p.person.id, name: "Second" });
    await caller("alice").tree.updatePerson({ treeId: tree.id, expectedRevision: 2, requestId: "n2", personId: p.person.id, name: "Third" });
    await expect(caller("alice").tree.historyPreview({ treeId: tree.id, revision: 2, mode: "undo" })).rejects.toThrow("edited later");
    await expect(caller("alice").tree.historyApply({ treeId: tree.id, revision: 2, mode: "undo", expectedRevision: 3, requestId: "conflict" })).rejects.toThrow("edited later");
    await expect(caller("alice").tree.historyApply({ treeId: tree.id, revision: 1, mode: "restore", expectedRevision: 2, requestId: "stale-preview" })).rejects.toThrow("after the preview");
    await expect(caller("bob").tree.history({ treeId: tree.id })).rejects.toThrow("not found");
    await expect(caller("bob").tree.historyDetail({ treeId: tree.id, revision: 1 })).rejects.toThrow("not found");
    await expect(caller("bob").tree.historyApply({ treeId: tree.id, revision: 1, mode: "restore", expectedRevision: 3, requestId: "private" })).rejects.toThrow("not found");
    const readerToken = await tokens.createMcpToken("alice", { name: "History reader", canWrite: false, expiresAt: null });
    const reader = await connect(readerToken.token);
    expect((await call(reader, "list_history", { treeId: tree.id })).entries).toHaveLength(4);
    expect((await reader.callTool({ name: "apply_history", arguments: { treeId: tree.id, revision: 1, mode: "restore", expectedRevision: 3, requestId: "read-only" } })).isError).toBe(true);
    expect((await caller("alice").tree.get({ id: tree.id }))!.revision).toBe(3);
  });

  test("restores whole versions through MCP as new audited revisions including relationships", async () => {
    const tree = await caller("alice").tree.create({ title: "Restore", sourceFormat: "native", data: emptyTree });
    const a = await caller("alice").tree.createPerson({ treeId: tree.id, expectedRevision: 0, requestId: "a", name: "A" });
    const b = await caller("alice").tree.createPerson({ treeId: tree.id, expectedRevision: 1, requestId: "b", name: "B" });
    await caller("alice").tree.createRelationship({ treeId: tree.id, expectedRevision: 2, requestId: "ab", type: "parent_child", personIds: [a.person.id], childIds: [b.person.id] });
    const token = await tokens.createMcpToken("alice", { name: "Restorer", canWrite: true, expiresAt: null });
    const mcp = await connect(token.token);
    const preview = await call(mcp, "preview_history", { treeId: tree.id, revision: 1, mode: "restore" });
    expect(preview.differences.some((d: any) => d.entity === "relationships")).toBe(true);
    const result = await call(mcp, "apply_history", { treeId: tree.id, revision: 1, mode: "restore", expectedRevision: 3, requestId: "restore" });
    expect(result.revision).toBe(4);
    const restored = (await caller("alice").tree.get({ id: tree.id }))!.data as any;
    expect(restored.people).toHaveLength(1);
    expect(restored.relationships).toHaveLength(0);
    const history = await caller("alice").tree.history({ treeId: tree.id });
    expect(history.entries).toHaveLength(5);
    expect(history.entries[0]).toMatchObject({ operation: "restore_revision", targetRevision: 1, source: "mcp" });
    // Restoring the previous head brings back both people and the relationship.
    await caller("alice").tree.historyApply({ treeId: tree.id, revision: 3, mode: "restore", expectedRevision: 4, requestId: "restore-head" });
    const full = (await caller("alice").tree.get({ id: tree.id }))!.data as any;
    expect(full.people).toHaveLength(2); expect(full.relationships).toHaveLength(1);
    await caller("alice").tree.delete({ id: tree.id });
    expect((await clientDb.execute({ sql: "select count(*) as n from genealogy_tree_history where tree_id=?", args: [tree.id] })).rows[0].n).toBe(0);
  });

  test("creates a baseline for existing trees and rejects undo that would leave dangling references", async () => {
    const tree = await caller("alice").tree.create({ title: "Legacy", sourceFormat: "native", data: emptyTree });
    const p = await caller("alice").tree.createPerson({ treeId: tree.id, expectedRevision: 0, requestId: "p", name: "Parent" });
    await clientDb.execute({ sql: "delete from genealogy_tree_history where tree_id=?", args: [tree.id] });
    const c = await caller("alice").tree.createPerson({ treeId: tree.id, expectedRevision: 1, requestId: "c", name: "Child" });
    const entries = (await caller("alice").tree.history({ treeId: tree.id })).entries;
    expect(entries.map(entry => entry.revision)).toEqual([2, 1]);
    expect(entries[1]!.source).toBe("baseline");
    expect((await caller("alice").tree.historyDetail({ treeId: tree.id, revision: 1 })).canUndo).toBe(false);
    await caller("alice").tree.createRelationship({ treeId: tree.id, expectedRevision: 2, requestId: "edge", type: "parent_child", personIds: [p.person.id], childIds: [c.person.id] });
    await expect(caller("alice").tree.historyPreview({ treeId: tree.id, revision: 2, mode: "undo" })).rejects.toThrow("participants must belong");
    expect((await caller("alice").tree.get({ id: tree.id }))!.revision).toBe(3);
  });

  test("rejects history undo when later relationships would make the restored edge cyclic", async () => {
    const tree = await caller("alice").tree.create({ title: "Cycle undo", sourceFormat: "native", data: emptyTree });
    const a = await caller("alice").tree.createPerson({ treeId: tree.id, expectedRevision: 0, requestId: "a", name: "A" });
    const b = await caller("alice").tree.createPerson({ treeId: tree.id, expectedRevision: 1, requestId: "b", name: "B" });
    await caller("alice").tree.createRelationship({ treeId: tree.id, expectedRevision: 2, requestId: "edge", type: "parent_child", personIds: [a.person.id], childIds: [b.person.id] });
    const document = structuredClone((await caller("alice").tree.get({ id: tree.id }))!.data) as any;
    document.relationships = [];
    await caller("alice").tree.update({ id: tree.id, expectedRevision: 3, data: document });
    await caller("alice").tree.createRelationship({ treeId: tree.id, expectedRevision: 4, requestId: "reverse", type: "parent_child", personIds: [b.person.id], childIds: [a.person.id] });
    await expect(caller("alice").tree.historyApply({ treeId: tree.id, revision: 4, mode: "undo", expectedRevision: 5, requestId: "cycle-undo" })).rejects.toThrow("ancestry cycle");
    expect((await caller("alice").tree.get({ id: tree.id }))!.revision).toBe(5);
  });

  test("rolls back documents, normalized rows and receipts if history insertion fails", async () => {
    const tree = await caller("alice").tree.create({ title: "Atomic", sourceFormat: "native", data: emptyTree });
    const objectCount = async () => Number((await clientDb.execute({ sql: "select count(*) as n from genealogy_tree_history_object where tree_id=?", args: [tree.id] })).rows[0].n);
    const objectsBefore = await objectCount();
    await clientDb.executeMultiple("CREATE TRIGGER fail_history BEFORE INSERT ON genealogy_tree_history WHEN NEW.operation = 'create_person' BEGIN SELECT RAISE(ABORT, 'history test failure'); END;");
    try {
      await expect(caller("alice").tree.createPerson({ treeId: tree.id, expectedRevision: 0, requestId: "atomic", name: "Must roll back" })).rejects.toThrow();
      expect((await caller("alice").tree.get({ id: tree.id }))!.revision).toBe(0);
      expect((await clientDb.execute({ sql: "select count(*) as n from genealogy_person where tree_id=?", args: [tree.id] })).rows[0].n).toBe(0);
      expect((await clientDb.execute({ sql: "select count(*) as n from genealogy_tree_change where tree_id=?", args: [tree.id] })).rows[0].n).toBe(0);
      expect((await caller("alice").tree.history({ treeId: tree.id })).entries).toHaveLength(1);
      expect(await objectCount()).toBe(objectsBefore);
    } finally { await clientDb.execute("DROP TRIGGER fail_history"); }
  });

  test("stores hashes only, supports independent tokens, expiry and owner-only revocation", async () => {
    const first = await caller("alice").mcpTokens.create({ name: "Permanent reader", canWrite: false, expiresAt: null });
    const second = await caller("alice").mcpTokens.create({ name: "Temporary writer", canWrite: true, expiresAt: Date.now() + 60_000 });
    const stored = (await clientDb.execute({sql:"select token_hash from mcp_token where id=?",args:[first.id]})).rows;
    expect(stored[0]!.token_hash).toBe(tokens.hashMcpToken(first.token));
    expect(stored[0]!.token_hash).not.toBe(first.token);
    const listed = await caller("alice").mcpTokens.list();
    expect(JSON.stringify(listed)).not.toContain(first.token);
    expect(JSON.stringify(listed)).not.toContain("tokenHash");
    expect((await caller("bob").mcpTokens.list()).length).toBe(0);
    expect((await caller("bob").mcpTokens.revoke({ id: first.id })).revoked).toBe(false);
    expect(await tokens.authenticateMcpToken(first.token, true)).toBeNull();
    expect(await tokens.authenticateMcpToken(first.token)).not.toBeNull();
    await clientDb.execute({sql:"update mcp_token set expires_at=? where id=?",args:[Date.now()-1,second.id]});
    expect(await tokens.authenticateMcpToken(second.token)).toBeNull();
    await expect(caller("alice").mcpTokens.create({ name: "past", canWrite: true, expiresAt: Date.now() - 1000 })).rejects.toThrow("future");
    await caller("alice").mcpTokens.revoke({ id: second.id });
    expect(await tokens.authenticateMcpToken(first.token)).not.toBeNull();
    await caller("alice").mcpTokens.revoke({ id: first.id });
    expect(await tokens.authenticateMcpToken(first.token)).toBeNull();
  });

  test("uses real MCP HTTP calls for isolated, versioned, idempotent person and relationship edits", async () => {
    const tree = await caller("alice").tree.create({ title: "Private tree", sourceFormat: "native", data: emptyTree });
    const write = await tokens.createMcpToken("alice", { name: "Writer", canWrite: true, expiresAt: null });
    const read = await tokens.createMcpToken("alice", { name: "Reader", canWrite: false, expiresAt: null });
    const bobToken = await tokens.createMcpToken("bob", { name: "Bob", canWrite: true, expiresAt: null });
    const alice = await connect(write.token), reader = await connect(read.token), bob = await connect(bobToken.token);
    expect((await call(alice, "list_trees")).some((item: any) => item.id === tree.id)).toBe(true);
    expect(await call(bob, "list_trees")).toEqual([]);
    expect((await bob.callTool({ name: "get_tree", arguments: { treeId: tree.id } })).isError).toBe(true);
    const parentInput = { treeId: tree.id, expectedRevision: 0, requestId: "parent", name: "Parent", gender: "M" };
    const parent = await call(alice, "create_person", parentInput);
    expect(parent.revision).toBe(1);
    expect(await call(alice, "create_person", parentInput)).toEqual(parent);
    expect((await alice.callTool({ name: "create_person", arguments: { ...parentInput, name: "Different" } })).isError).toBe(true);
    expect((await alice.callTool({ name: "create_person", arguments: { ...parentInput, requestId: "stale" } })).isError).toBe(true);
    const child = await call(alice, "create_person", { treeId: tree.id, expectedRevision: 1, requestId: "child", name: "Child" });
    const relation = await call(alice, "create_relationship", { treeId: tree.id, expectedRevision: 2, requestId: "family", type: "parent_child", personIds: [parent.person.id], childIds: [child.person.id] });
    expect(relation.revision).toBe(3);
    expect((await call(reader, "get_person", { treeId: tree.id, personId: child.person.id })).relationships).toHaveLength(1);
    expect((await reader.callTool({ name: "create_person", arguments: { ...parentInput, expectedRevision: 3, requestId: "forbidden" } })).isError).toBe(true);
    expect((await alice.callTool({ name: "create_relationship", arguments: { treeId: tree.id, expectedRevision: 3, requestId: "cycle", type: "parent_child", personIds: [child.person.id], childIds: [parent.person.id] } })).isError).toBe(true);
    expect((await alice.callTool({ name: "create_relationship", arguments: { treeId: tree.id, expectedRevision: 3, requestId: "foreign", type: "partner", personIds: [parent.person.id, "foreign-person"] } })).isError).toBe(true);
    const childRowBefore = (await clientDb.execute({ sql: "select * from genealogy_person where id=?", args: [`${tree.id}:person:${child.person.id}`] })).rows[0];
    await call(alice, "update_person", { treeId: tree.id, expectedRevision: 3, requestId: "rename", personId: parent.person.id, name: "Renamed parent" });
    const childRowAfter = (await clientDb.execute({ sql: "select * from genealogy_person where id=?", args: [`${tree.id}:person:${child.person.id}`] })).rows[0];
    expect(childRowAfter).toEqual(childRowBefore);
    await call(alice, "update_relationship", { treeId: tree.id, expectedRevision: 4, requestId: "date1", relationshipId: relation.relationship.id, type: "parent_child", personIds: [parent.person.id], childIds: [child.person.id], startDate: "1900" });
    await call(alice, "update_relationship", { treeId: tree.id, expectedRevision: 5, requestId: "date2", relationshipId: relation.relationship.id, type: "parent_child", personIds: [parent.person.id], childIds: [child.person.id], startDate: "1901" });
    const saved = await caller("alice").tree.get({ id: tree.id });
    const updated = await caller("alice").tree.update({ id: tree.id, expectedRevision: 6, data: saved!.data as any });
    expect(updated.revision).toBe(7);
    await expect(caller("alice").tree.update({ id: tree.id, expectedRevision: 6, data: saved!.data as any })).rejects.toThrow("another connection");
    expect((await clientDb.execute({ sql: "select count(*) as count from genealogy_person where tree_id=?", args: [tree.id] })).rows[0].count).toBe(2);
    expect((await call(reader, "get_tree", { treeId: tree.id })).revision).toBe(7);
    expect((await fetch(endpoint)).status).toBe(401);
    expect((await fetch(`${endpoint}?token=${write.token}`)).status).toBe(401);
    expect((await fetch(endpoint, { method: "POST", headers: { Authorization: `Bearer ${write.token}`, Origin: "https://evil.example" } })).status).toBe(403);
    await caller("alice").mcpTokens.revoke({ id: write.id });
    expect((await fetch(endpoint, { method: "POST", headers: { Authorization: `Bearer ${write.token}` } })).status).toBe(401);
    expect((await call(reader, "get_tree", { treeId: tree.id })).id).toBe(tree.id);
  });

  test("prevents lost updates from simultaneous independent MCP connections", async () => {
    const tree = await caller("alice").tree.create({title:"Concurrent edits",sourceFormat:"native",data:emptyTree});
    const firstToken = await tokens.createMcpToken("alice",{name:"First connection",canWrite:true,expiresAt:null});
    const secondToken = await tokens.createMcpToken("alice",{name:"Second connection",canWrite:true,expiresAt:null});
    const first = await connect(firstToken.token), second = await connect(secondToken.token);
    const results = await Promise.all([first,second].map((client,index)=>client.callTool({
      name:"create_person",arguments:{treeId:tree.id,expectedRevision:0,requestId:`concurrent-${index}`,name:`Person ${index}`},
    })));
    expect(results.filter(result=>!result.isError)).toHaveLength(1);
    expect(results.filter(result=>result.isError)).toHaveLength(1);
    const saved = await caller("alice").tree.get({id:tree.id});
    expect(saved!.revision).toBe(1);
    expect((saved!.data as any).people).toHaveLength(1);
  });
});
