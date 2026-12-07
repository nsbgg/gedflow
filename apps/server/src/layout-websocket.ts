// @ts-ignore ws is a runtime dependency; Bun's type catalog doesn't ship @types/ws.
import { WebSocketServer } from "ws";
import { LayoutJobPool, type LayoutWorker } from "./layout-job-pool";
type LayoutOptions = {
    main_id: string;
    show_all_people: boolean;
    layout_mode: "detailed" | "fast";
    ancestry_depth: number;
    progeny_depth: number;
    node_separation: number;
    level_separation: number;
    fallback_to_fast: boolean;
    max_crossings?: number;
};
type HttpServer = {
    on: (event: string, handler: (...args: any[]) => void) => void;
};
const maxPayload = Number(process.env.GEDFLOW_LAYOUT_MAX_BYTES) || 50 * 1024 * 1024;
const maxConnections = Number(process.env.GEDFLOW_LAYOUT_MAX_CONNECTIONS) || 4;
const allowedOrigin = process.env.GEDFLOW_WEB_ORIGIN || process.env.CORS_ORIGIN;
export function attachLayoutWebSocketServer(httpServer: HttpServer, options: { idleMs?: number; uploadMs?: number; heartbeatMs?: number; clientAddress?: (request: any) => string } = {}) {
    let activeConnections = 0;
    const peers = new Map<string, { active: number; attempts: number; expires: number }>();
    const server = new WebSocketServer({ noServer: true, maxPayload });
    const workerPath = import.meta.url.includes("/dist/") ? "../src/layout-worker.ts" : "./layout-worker.ts";
    const pool = new LayoutJobPool(() => new Worker(new URL(workerPath, import.meta.url).href) as unknown as LayoutWorker, Math.max(1, Math.min(8, Number(process.env.GEDFLOW_LAYOUT_WORKERS) || 2)));
    server.on("close", () => pool.close());
    httpServer.on("upgrade", (request: any, transport: any, head: any) => {
        if (new URL(request.url || "/", `http://${request.headers.host || "localhost"}`).pathname !== "/layout") {
            transport.destroy();
            return;
        }
        const origin = request.headers.origin;
        const address = options.clientAddress?.(request) || request.socket?.remoteAddress || 'unknown';
        const now = Date.now();
        for (const [key, peer] of peers) if (!peer.active && peer.expires <= now) peers.delete(key);
        const peer = peers.get(address) || { active: 0, attempts: 0, expires: now + 60_000 };
        if (peer.expires <= now) { peer.attempts = 0; peer.expires = now + 60_000; }
        if ((peers.size >= 10000 && !peers.has(address)) || peer.attempts >= 20 || peer.active >= 2) {
            transport.write('HTTP/1.1 429 Too Many Requests\r\nConnection: close\r\n\r\n'); transport.destroy(); return;
        }
        peer.attempts++; peers.set(address, peer);
        if ((!origin || !allowedOrigin || origin !== allowedOrigin) || activeConnections >= maxConnections) {
            const status = activeConnections >= maxConnections ? "503 Service Unavailable" : "403 Forbidden";
            transport.write(`HTTP/1.1 ${status}\r\nConnection: close\r\n\r\n`);
            transport.destroy();
            return;
        }
        server.handleUpgrade(request, transport, head, (socket: any) => {
            activeConnections++;
            peer.active++;
            server.emit("connection", socket, request);
        });
    });
    server.on("connection", (socket: any, request: any) => {
        const peer = peers.get(options.clientAddress?.(request) || request.socket?.remoteAddress || "unknown");
        let deadline: ReturnType<typeof setTimeout>;
        let heartbeat: ReturnType<typeof setInterval> | undefined;
        let awaitingPong = false;
        const expireAfter = (ms: number) => { clearTimeout(deadline); deadline = setTimeout(() => socket.terminate(), ms); deadline.unref?.(); };
        const startCalculation = () => {
            clearTimeout(deadline);
            clearInterval(heartbeat);
            awaitingPong = false;
            // Keep proxies connected during silent computation; cancel only
            // when the consumer disconnects or stops answering heartbeats.
            heartbeat = setInterval(() => {
                if (awaitingPong || socket.readyState !== 1) { releaseConnection(); socket.terminate(); return; }
                awaitingPong = true;
                socket.ping();
            }, options.heartbeatMs ?? 25_000);
            heartbeat.unref?.();
        };
        socket.on('pong', () => { awaitingPong = false; });
        expireAfter(options.idleMs ?? 15_000);
        let awaitingGedcom: {
            requestId: string;
            options: LayoutOptions;
            importLimits?: { people: number; partners: number; connections: number };
        } | undefined;
        let activeRequestId: string | undefined;
        let unsubscribe: (() => void) | undefined;
        let connectionReleased = false;
        const send = (message: Record<string, unknown>) => {
            if (socket.readyState !== 1) return;
            socket.send(JSON.stringify(message));
            if (message.type === "complete" || message.type === "error") {
                clearInterval(heartbeat);
                expireAfter(options.idleMs ?? 15_000);
            }
        };
        const releaseConnection = () => {
            if (connectionReleased)
                return;
            connectionReleased = true;
            clearTimeout(deadline);
            clearInterval(heartbeat);
            if (peer) peer.active = Math.max(0, peer.active - 1);
            activeConnections = Math.max(0, activeConnections - 1);
            unsubscribe?.();
        };
        socket.on("message", (raw: any, isBinary: boolean) => {
            if (isBinary) {
                if (!awaitingGedcom) {
                    send({ type: "error", requestId: activeRequestId, message: "Unexpected family file data" });
                    return;
                }
                const pending = awaitingGedcom;
                awaitingGedcom = undefined;
                startCalculation();
                const bytes = raw instanceof ArrayBuffer ? new Uint8Array(raw) : new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength);
                try {
                    unsubscribe = pool.subscribe({ type: "gedcom", text: new TextDecoder().decode(bytes), options: pending.options, importLimits: pending.importLimits }, pending.requestId, send);
                }
                catch (error) {
                    send({ type: "error", requestId: pending.requestId, message: error instanceof Error ? error.message : "Layout request failed" });
                }
                return;
            }
            let requestId: string | undefined;
            try {
                const payload = JSON.parse(raw.toString("utf8")) as Record<string, unknown>;
                requestId = typeof payload.requestId === "string" && payload.requestId.length > 0 && payload.requestId.length <= 200 ? payload.requestId : undefined;
                if (activeRequestId)
                    throw new Error("Only one layout request per connection is supported");
                if (payload.type === "gedcom") {
                    if (!requestId || !isLayoutOptions(payload.options))
                        throw new Error("Invalid import request");
                    activeRequestId = requestId;
                    const importLimits = isImportLimits(payload.importLimits) ? payload.importLimits : undefined;
                    awaitingGedcom = { requestId, options: payload.options, importLimits };
                    expireAfter(options.uploadMs ?? 30_000);
                    socket.send(JSON.stringify({ type: "progress", requestId, stage: "Uploading family file" }));
                }
                else if (payload.type === "layout") {
                    if (!requestId || !isLayoutOptions(payload.options) || !isLayoutData(payload.data))
                        throw new Error("Invalid layout request");
                    activeRequestId = requestId;
                    startCalculation();
                    const previous = payload.previous && typeof payload.previous === 'object'
                        ? payload.previous as Record<string, unknown> : undefined;
                    if (previous && (!isLayoutData(previous.data) || !isLayoutTree(previous.tree)))
                        throw new Error('Invalid previous layout');
                    unsubscribe = pool.subscribe({ type: "layout", data: payload.data,
                        ...(previous ? { previous: previous as { data: unknown[]; tree: Record<string, unknown> } } : {}),
                        options: payload.options }, requestId, send, payload.reuse === true);
                }
                else
                    throw new Error("Unknown layout request");
            }
            catch (error) {
                send({ type: "error", requestId, message: error instanceof Error ? error.message : "Invalid request" });
            }
        });
        socket.on("close", releaseConnection);
        socket.on("error", releaseConnection);
    });
    return server;
}
function isLayoutOptions(value: unknown): value is LayoutOptions {
    if (!value || typeof value !== "object")
        return false;
    const options = value as Partial<LayoutOptions>;
    return typeof options.main_id === "string" && options.main_id.length <= 200
        && typeof options.show_all_people === "boolean"
        && (options.layout_mode === "detailed" || options.layout_mode === "fast")
        && typeof options.fallback_to_fast === "boolean"
        && (options.max_crossings===undefined || (Number.isSafeInteger(options.max_crossings)&&options.max_crossings!>=0&&options.max_crossings!<=10000000))
        && Number.isFinite(options.ancestry_depth) && options.ancestry_depth! >= 0 && options.ancestry_depth! <= 100
        && Number.isFinite(options.progeny_depth) && options.progeny_depth! >= 0 && options.progeny_depth! <= 100
        && Number.isFinite(options.node_separation) && options.node_separation! >= 16 && options.node_separation! <= 2000
        && Number.isFinite(options.level_separation) && options.level_separation! >= 16 && options.level_separation! <= 2000;
}
function isImportLimits(value: unknown): value is { people: number; partners: number; connections: number } {
    if (!value || typeof value !== "object") return false;
    const limits = value as Record<string, unknown>;
    return [limits.people, limits.partners, limits.connections].every(limit => Number.isSafeInteger(limit) && (limit as number) >= 0);
}
function isLayoutData(value: unknown): value is Array<Record<string, any>> {
    return Array.isArray(value) && value.length > 0 && value.length <= (Number(process.env.GEDFLOW_LAYOUT_MAX_PEOPLE) || 10000)
        && value.every(person => person && typeof person === "object" && typeof person.id === "string" && person.id.length <= 200 && person.data && typeof person.data === "object" && person.rels && typeof person.rels === "object");
}
function isLayoutTree(value: unknown): value is Record<string, unknown> {
    if (!value || typeof value !== 'object') return false;
    const tree = value as Record<string, unknown>;
    return Array.isArray(tree.nodes) && Array.isArray(tree.links) && tree.nodes.length <= 10000
        && tree.links.length <= 100000 && tree.dim !== null && typeof tree.dim === 'object';
}
