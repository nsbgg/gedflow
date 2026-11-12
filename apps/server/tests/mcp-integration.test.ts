import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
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
  for (const file of readdirSync(new URL('../../../packages/db/src/migrations/', import.meta.url)).filter(name => name.endsWith('.sql')).sort()) {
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
    expect((await clientDb.execute("select count(*) as count from genealogy_person")).rows[0].count).toBe(2);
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
