import type { Data } from "../types/data";
import { createGedflowJson } from "../utils/gedflow-json";

const serverUrl = (import.meta.env.VITE_SERVER_URL as string | undefined) || "http://localhost:3000";

type TrpcResponse<T> = {
  result?: { data?: { json?: T } };
  error?: { message?: string; json?: { message?: string }; data?: { message?: string; code?: string } };
};

async function callTreeApi<T>(procedure: "create" | "get" | "update" | "delete" | "list", input?: unknown): Promise<T> {
  const isQuery = procedure === "list" || procedure === "get";
  const endpoint = isQuery && input !== undefined
    ? `${serverUrl}/trpc/tree.${procedure}?input=${encodeURIComponent(JSON.stringify(input))}`
    : `${serverUrl}/trpc/tree.${procedure}`;
  const response = await fetch(endpoint, {
    method: isQuery ? "GET" : "POST",
    credentials: "include",
    ...(isQuery ? {} : {
      headers: { "content-type": "application/json" },
      body: input === undefined ? undefined : JSON.stringify(input),
    }),
  });
  const responseText = await response.text();
  let payload: TrpcResponse<T>;
  try {
    payload = JSON.parse(responseText) as TrpcResponse<T>;
  } catch (parseError) {
    const contentType = response.headers.get("content-type") || "unknown";
    throw new Error(`Tree ${procedure} returned an invalid server response (HTTP ${response.status}, ${contentType})`, { cause: parseError });
  }
  if (!response.ok || payload.error) {
    const message = payload.error?.json?.message || payload.error?.message || payload.error?.data?.message;
    if (response.status === 413) throw new Error("This family tree is too large to save. Please remove some images or import it as a guest tree.");
    throw new Error(message || `Tree ${procedure} failed`);
  }
  const result = payload.result?.data?.json ?? (payload.result?.data as unknown as T | undefined);
  if (result === undefined) throw new Error(`Tree ${procedure} returned no result`);
  return result;
}

export function createAccountTree(title: string, data: Data) {
  return callTreeApi<{ id: string }>("create", { title, sourceFormat: "native", data: createGedflowJson(data) });
}

export type AccountTree = {
  id: string;
  title: string;
  sourceFormat: "gedcom" | "json" | "native" | null;
  updatedAt: string | Date;
};

export function listAccountTrees() {
  return callTreeApi<AccountTree[]>("list");
}

export type AccountTreeDocument = {
  id: string;
  title: string;
  sourceFormat: AccountTree["sourceFormat"];
  data: unknown;
};

export function getAccountTree(id: string) {
  return callTreeApi<AccountTreeDocument | null>("get", { id });
}

export function updateAccountTree(id: string, data: Data, title?: string) {
  return callTreeApi<{ updated: boolean }>("update", { id, ...(title ? { title } : {}), data: createGedflowJson(data) });
}

export function deleteAccountTree(id: string) {
  return callTreeApi<{ deleted: boolean }>("delete", { id });
}
