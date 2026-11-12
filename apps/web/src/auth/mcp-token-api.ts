const serverUrl = (import.meta.env.VITE_SERVER_URL as string | undefined) || "http://localhost:3000";
export const mcpEndpoint = `${serverUrl.replace(/\/$/, "")}/mcp`;

export type McpTokenInfo = {
  id: string; name: string; prefix: string; canWrite: boolean;
  expiresAt: string | null; createdAt: string; lastUsedAt: string | null;
};

async function call<T>(procedure: "list" | "create" | "revoke", input?: unknown): Promise<T> {
  const query = procedure === "list";
  const response = await fetch(`${serverUrl}/trpc/mcpTokens.${procedure}`, {
    method: query ? "GET" : "POST", credentials: "include", cache: "no-store",
    ...(query ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(input) }),
  });
  const payload = await response.json();
  if (!response.ok || payload.error) throw new Error(payload.error?.json?.message || payload.error?.message || "MCP token request failed");
  return (payload.result?.data?.json ?? payload.result?.data) as T;
}

export const listMcpTokens = () => call<McpTokenInfo[]>("list");
export const createMcpToken = (input: { name: string; canWrite: boolean; expiresAt: number | null }) =>
  call<McpTokenInfo & { token: string }>("create", input);
export const revokeMcpToken = (id: string) => call<{ revoked: boolean }>("revoke", { id });
