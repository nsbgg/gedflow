import { consumeRequestBudget } from '@gedflow/api/services/request-limit';
import { createContext } from "@gedflow/api/context";
import { appRouter } from "@gedflow/api/routers/index";
import { auth, authCapabilities } from "@gedflow/auth";
import { env } from "@gedflow/env/server";
import { createExpressMiddleware } from "@trpc/server/adapters/express";
import { toNodeHandler } from "../node_modules/better-auth/dist/integrations/node.mjs";
import cors from "cors";
import express from "express";
import { attachLayoutWebSocketServer } from "./layout-websocket";
import { attachMcpServer } from "./mcp-server";
import { setAuthClientIp } from './auth-client-ip';

const app = express();
app.use((req, res, next) => {
  if (req.headers.origin && req.headers.origin !== env.CORS_ORIGIN) { res.status(403).end(); return; }
  try { consumeRequestBudget('http:' + req.socket.remoteAddress, 300); }
  catch { res.status(429).json({ error: { message: 'Too many requests. Please try again shortly.' } }); return; }
  next();
});
if (env.GEDFLOW_TRUSTED_PROXIES) {
  app.set('trust proxy', env.GEDFLOW_TRUSTED_PROXIES.split(',').map(value => value.trim()).filter(Boolean));
}

app.use(
  cors({
    origin: env.CORS_ORIGIN,
    methods: ["GET", "POST", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization", "MCP-Protocol-Version", "Mcp-Session-Id"],
    credentials: true,
  }),
);

app.get('/api/auth-capabilities', (_req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json(authCapabilities);
});
app.all("/api/auth{/*path}", setAuthClientIp, toNodeHandler(auth));
attachMcpServer(app);

app.use("/trpc", (req, res, next) => {
  if(req.path.includes("mcpTokens.") || req.path.startsWith("/tree.") || req.path.startsWith('/account.')) res.setHeader("Cache-Control", "no-store");
  if (req.headers.origin && req.headers.origin !== env.CORS_ORIGIN) { res.status(403).end(); return; }
  next();
});

const jsonBodyLimit = process.env.GEDFLOW_JSON_BODY_LIMIT || "50mb";
app.use(express.json({ limit: jsonBodyLimit }));

app.use(
  "/trpc",
  createExpressMiddleware({
    router: appRouter,
    createContext,
  }),
);

app.get("/", (_req, res) => {
  res.status(200).send("OK");
});

app.use((error: unknown, _req: express.Request, res: express.Response, next: express.NextFunction) => {
  const status = typeof error === "object" && error !== null && "status" in error && typeof error.status === "number"
    ? error.status
    : 500;
  if (status === 413) {
    res.status(413).json({ error: { message: "The request is too large. Please use a smaller file or fewer images." } });
    return;
  }
  if (status === 400) {
    res.status(400).json({ error: { message: "The request contains invalid JSON." } });
    return;
  }
  next(error);
});

const port = Number(process.env.PORT) || 3000;
const httpServer = app.listen(port, () => {
  console.log(`Server is running on http://localhost:${port}`);
});
attachLayoutWebSocketServer(httpServer);
console.log(`Layout WebSocket is available at ws://localhost:${port}/layout`);
