import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { authenticateMcpToken } from "@gedflow/api/services/mcp-tokens";
import { createPerson, createPersonInput, createRelationship, createRelationshipInput, getOwnedTree, listOwnedTrees,
  updatePerson, updatePersonInput, updateRelationship, updateRelationshipInput } from "@gedflow/api/services/tree-editing";
import { canonicalDocument } from "@gedflow/api/services/tree-document";
import { listTreeHistory, getTreeHistory, previewTreeHistory, applyTreeHistory, historyListInput, historyDetailInput, historyPreviewInput, historyApplyInput, type HistoryActor } from "@gedflow/api/services/tree-history";
import { env } from "@gedflow/env/server";
import { TRPCError } from "@trpc/server";
import express from "express";
import { z } from "zod";

const rateWindows = new Map<string, { count: number; reset: number }>();
function allowRequest(key: string) {
  const now = Date.now();
  if (rateWindows.size >= 5000) for (const [id, window] of rateWindows) if (window.reset <= now) rateWindows.delete(id);
  const current = rateWindows.get(key);
  if (!current || current.reset <= now) {
    if (!current && rateWindows.size >= 5000) return false;
    rateWindows.set(key, { count: 1, reset: now + 60_000 });
    return true;
  }
  return ++current.count <= 120;
}

export function createGedflowMcpServer(secret: string) {
  const server = new McpServer({ name: "gedflow", version: "0.1.0" });
  const tool = <Shape extends z.ZodRawShape, Config extends z.core.$ZodObjectConfig>(
    name: string, description: string, schema: z.ZodObject<Shape, Config>, write: boolean,
    operation: (userId: string, input: z.output<typeof schema>, actor?: HistoryActor) => Promise<unknown>) => {
    server.registerTool<z.ZodRawShape, typeof schema>(name, { description, inputSchema: schema,
      annotations: { readOnlyHint: !write, destructiveHint: false, idempotentHint: write, openWorldHint: false } }, async input => {
      try {
        // Validate every tool invocation, including revocation and expiration.
        const actor = await authenticateMcpToken(secret, write);
        if (!actor) throw new TRPCError({ code: "UNAUTHORIZED", message: write ? "A valid token with write access is required" : "Token expired or revoked" });
        const result = await operation(actor.userId, input, { source: "mcp", connectionName: actor.tokenName });
        return { content: [{ type: "text", text: JSON.stringify(result) }], structuredContent: { result } };
      } catch (error) {
        const known = error instanceof TRPCError || error instanceof z.ZodError;
        return { isError: true, content: [{ type: "text", text: known ? error.message : "The operation could not be completed" }] };
      }
    });
  };
  tool("list_trees", "List this account's family trees and their current revisions", z.object({}).strict(), false,
    userId => listOwnedTrees(userId));
  tool("get_tree", "Get private tree metadata and revision. Read the current revision before editing.",
    z.object({ treeId: z.string().min(1).max(200) }).strict(), false, async (userId, { treeId }) => {
      const tree = await getOwnedTree(userId, treeId);
      const document = canonicalDocument.parse(tree.data);
      return { id: tree.id, title: tree.title, revision: tree.revision, people: document.people.length, relationships: document.relationships.length };
    });
  tool("search_people", "Find people in one of this account's trees by name or person ID", z.object({
    treeId: z.string().min(1).max(200), query: z.string().max(200), limit: z.number().int().min(1).max(100).default(30),
  }).strict(), false, async (userId, { treeId, query, limit }) => {
    const tree = await getOwnedTree(userId, treeId);
    const document = canonicalDocument.parse(tree.data);
    const needle = query.toLocaleLowerCase();
    return { revision: tree.revision, people: document.people.filter(person => person.id === query || person.names.some(name => name.value.toLocaleLowerCase().includes(needle)))
      .slice(0, limit).map(person => ({ id: person.id, names: person.names, gender: person.gender })) };
  });
  tool("get_person", "Read a person and their relationships from this account's tree", z.object({
    treeId: z.string().min(1).max(200), personId: z.string().min(1).max(200),
  }).strict(), false, async (userId, { treeId, personId }) => {
    const tree = await getOwnedTree(userId, treeId);
    const document = canonicalDocument.parse(tree.data);
    const person = document.people.find(person => person.id === personId);
    if (!person) throw new TRPCError({ code: "NOT_FOUND", message: "Person not found" });
    return { revision: tree.revision, person, relationships: document.relationships.filter(relation => relation.personIds.includes(personId) || relation.childIds.includes(personId)) };
  });
  tool("create_person", "Create a person. Supply expectedRevision and a unique requestId; reuse requestId for an identical retry.", createPersonInput, true, createPerson);
  tool("update_person", "Update person details without discarding other fields. Requires current expectedRevision and an idempotent requestId.", updatePersonInput, true, updatePerson);
  tool("create_relationship", "Create a partnership or parent-child relationship between existing people in this tree. Requires current expectedRevision and a unique requestId.", createRelationshipInput, true, createRelationship);
  tool("update_relationship", "Edit a relationship's participants and dates. Requires current expectedRevision and a unique requestId.", updateRelationshipInput, true, updateRelationship);
  tool("list_history", "List private tree history, newest first. Use beforeRevision to load earlier entries.", historyListInput, false, listTreeHistory);
  tool("get_history", "Inspect the before/after changes in one tree revision.", historyDetailInput, false, getTreeHistory);
  tool("preview_history", "Preview undo of one change or restoration of a complete revision. Undo preserves unrelated later edits and rejects overlapping edits.", historyPreviewInput, false, previewTreeHistory);
  tool("apply_history", "Apply a reviewed history action as a new revision. Use the preview's currentRevision as expectedRevision and a unique requestId. Restore replaces the complete current tree; undo only reverts the selected change.", historyApplyInput, true, applyTreeHistory);
  return server;
}

export function attachMcpServer(app: express.Express) {
  app.all("/mcp", express.json({ limit: "1mb" }), async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    const origin = req.headers.origin;
    const allowedOrigins = [env.CORS_ORIGIN, new URL(env.BETTER_AUTH_URL).origin];
    if (origin && !allowedOrigins.includes(origin)) { res.status(403).json({ error: "Origin is not allowed" }); return; }
    if (!allowRequest(`ip:${req.socket.remoteAddress || "unknown"}`)) { res.status(429).json({ error: "Too many requests" }); return; }
    const match = /^Bearer (gf_mcp_[A-Za-z0-9_-]{43})$/.exec(req.headers.authorization || "");
    let actor: Awaited<ReturnType<typeof authenticateMcpToken>>;
    try {
      actor = match ? await authenticateMcpToken(match[1]!) : null;
    } catch {
      res.status(503).json({ error: "MCP authentication is temporarily unavailable" }); return;
    }
    if (!actor) {
      res.setHeader("WWW-Authenticate", 'Bearer realm="gedflow-mcp"');
      res.status(401).json({ error: "A valid MCP token is required" }); return;
    }
    if (!allowRequest(`user:${actor.userId}`)) { res.status(429).json({ error: "Too many requests" }); return; }
    if (req.method !== "POST") { res.setHeader("Allow", "POST"); res.status(405).end(); return; }
    const server = createGedflowMcpServer(match![1]!);
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    res.on("close", () => { void transport.close(); void server.close(); });
    try {
      await server.connect(transport);
      await transport.handleRequest(req, res, req.body);
    } catch {
      if (!res.headersSent) res.status(500).json({ jsonrpc: "2.0", id: null, error: { code: -32603, message: "MCP request failed" } });
    }
  });
}
