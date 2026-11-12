import type { Data } from "../types/data";
import type { ImportChoiceResponse, LayoutOptions, LayoutResponse, LayoutTreeDto } from "../layout/layout-protocol";
import { getInitialMainId } from "../utils/import-layout";
import { collaborationLayoutData } from '../layout/collaboration-data';

const serverUrl = (import.meta.env.VITE_SERVER_URL as string | undefined) || "http://localhost:3000";
const layoutUrl = (import.meta.env.VITE_LAYOUT_WS_URL as string | undefined) || (() => {
  const url = new URL(serverUrl);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  url.pathname = "/layout";
  return url.toString();
})();

type LayoutInput = {
  reuse?: boolean;
  data?: Data;
  gedcomFile?: File;
  importLimits?: { people: number; partners: number; connections: number };
  previous?: { data: Data; tree: LayoutTreeDto };
  options: LayoutOptions;
  onProgress?: (stage: string) => void;
  signal?: AbortSignal;
};
type ResultAssembly = {
  counts: { data: number; nodes: number; links: number };
  data: Data;
  tree: Omit<LayoutTreeDto, "nodes" | "links"> & { nodes: LayoutTreeDto["nodes"]; links: LayoutTreeDto["links"] };
};

// Card images are already available in the browser. Sending embedded data URLs
// to the layout worker can make a saved tree exceed the WebSocket frame limit.
// Positioning only needs the person's other data and relationships.
export function withoutLayoutMedia(data: Data): Data {
  return data.map(person => {
    const layoutData = { ...person.data };
    delete layoutData.images;
    delete layoutData.avatar;
    return { ...person, data: layoutData };
  });
}

export function calculateLayoutRemotely(input: LayoutInput): Promise<LayoutResponse | ImportChoiceResponse> {
  return new Promise((resolve, reject) => {
    const requestId = crypto.randomUUID();
    const socket = new WebSocket(layoutUrl);
    socket.binaryType = "arraybuffer";
    let settled = false;
    let assembly: ResultAssembly | null = null;
    let importChoice: ImportChoiceResponse | null = null;
    const timeout = window.setTimeout(() => finish(new Error("The layout service took too long to respond")), 15 * 60_000);
    const cleanup = () => {
      window.clearTimeout(timeout);
      input.signal?.removeEventListener("abort", onAbort);
      socket.onopen = null;
      socket.onmessage = null;
      socket.onerror = null;
      socket.onclose = null;
    };
    const finish = (error?: Error, result?: LayoutResponse | ImportChoiceResponse) => {
      if (settled) return;
      settled = true;
      cleanup();
      if (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING) socket.close();
      if (error) reject(error);
      else resolve(result!);
    };
    const onAbort = () => finish(new DOMException("Layout request cancelled", "AbortError"));
    if (input.signal?.aborted) return onAbort();
    input.signal?.addEventListener("abort", onAbort, { once: true });
    socket.onopen = async () => {
      try {
        if (input.gedcomFile) {
          socket.send(JSON.stringify({ type: "gedcom", requestId, options: input.options, importLimits: input.importLimits }));
          socket.send(await input.gedcomFile.arrayBuffer());
        } else if (input.data) {
          const layoutData = input.reuse ? collaborationLayoutData : withoutLayoutMedia;
          socket.send(JSON.stringify({ type: "layout", requestId, data: layoutData(input.data),
            ...(input.previous ? { previous: { data: layoutData(input.previous.data), tree: input.previous.tree } } : {}),
            options: input.options, reuse: input.reuse === true }));
        } else throw new Error("No family data was provided");
      } catch (error) {
        finish(error instanceof Error ? error : new Error("Could not send the family data"));
      }
    };
    socket.onmessage = event => {
      if (typeof event.data !== "string") return finish(new Error("The layout service returned an invalid response"));
      let message: Record<string, unknown>;
      try { message = JSON.parse(event.data) as Record<string, unknown>; }
      catch { return finish(new Error("The layout service returned an invalid response")); }
      if (message.requestId !== requestId) return;
      if (message.type === "progress") {
        if (typeof message.stage === "string") input.onProgress?.(message.stage);
      } else if (message.type === "error") {
        finish(new Error(typeof message.message === "string" ? message.message : "Layout calculation failed"));
      } else if (message.type === "result-start") {
        const counts = message.counts as ResultAssembly["counts"] | undefined;
        const meta = message.tree as Omit<LayoutTreeDto, "nodes" | "links"> | undefined;
        if (!counts || !meta || !Number.isInteger(counts.data) || !Number.isInteger(counts.nodes) || !Number.isInteger(counts.links)) {
          finish(new Error("The layout service returned invalid graph metadata"));
          return;
        }
        assembly = { counts, data: [], tree: { ...meta, nodes: [], links: [] } };
      } else if (message.type === "result-chunk") {
        if (!assembly || !Array.isArray(message.items) || !Number.isInteger(message.offset)) {
          finish(new Error("The layout service sent an incomplete graph"));
          return;
        }
        const target = message.kind === "data" ? assembly.data : message.kind === "nodes" ? assembly.tree.nodes : message.kind === "links" ? assembly.tree.links : null;
        if (!target || message.offset !== target.length) {
          finish(new Error("The layout service sent graph chunks out of order"));
          return;
        }
        target.push(...message.items as never[]);
      } else if (message.type === "complete") {
        if (importChoice) return finish(undefined, importChoice);
        if (!assembly || assembly.data.length !== assembly.counts.data || assembly.tree.nodes.length !== assembly.counts.nodes || assembly.tree.links.length !== assembly.counts.links) {
          finish(new Error("The layout service returned an incomplete graph"));
          return;
        }
        const sourceById = input.data && new Map(input.data.map(person => [person.id, person]));
        const data = sourceById
          ? assembly.data.map(person => sourceById.get(person.id) || person)
          : assembly.data;
        finish(undefined, { requestId, data, tree: assembly.tree });
      } else if (message.type === "import-choice-required") {
        if (!Array.isArray(message.data) || !message.data.length
          || !Number.isInteger(message.people) || !Number.isInteger(message.maxPartners) || !Number.isInteger(message.maxConnections)
          || (message.reason !== "threshold" && message.reason !== "detailed-failed")) {
          finish(new Error("The layout service returned invalid import details"));
          return;
        }
        const data = message.data as Data;
        importChoice = {
          choiceRequired: true,
          reason: message.reason,
          data,
          mainId: typeof message.mainId === "string" && message.mainId ? message.mainId : getInitialMainId(data),
          people: message.people as number,
          maxPartners: message.maxPartners as number,
          maxConnections: message.maxConnections as number,
        };
      }
    };
    socket.onerror = () => finish(new Error("Could not connect to the family layout service"));
    socket.onclose = event => {
      if (!settled) finish(new Error(event.reason || "The layout connection closed unexpectedly"));
    };
  });
}
