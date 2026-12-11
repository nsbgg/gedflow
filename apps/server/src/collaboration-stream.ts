import type { Express } from 'express';
import { auth } from '@gedflow/auth';
import { treeAccess, viewerDocument } from '@gedflow/api/services/tree-access';
import { collaborationPresence, connectCollaborator, disconnectCollaborator, renewCollaborator,
  onCollaborationActivity, selectCollaborativePerson } from '@gedflow/api/services/collaboration';
import { z } from 'zod';
import { consumeRequestBudget } from '@gedflow/api/services/request-limit';

/** Cookie-authenticated SSE. No private tree data is placed in broadcasts. */
export function attachCollaborationStream(app: Express) {
  app.get('/collaboration/:treeId', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const treeId = z.string().uuid().safeParse(req.params.treeId);
    const connectionId = z.string().uuid().safeParse(req.query.connection);
    // Same-origin EventSource GETs can omit Origin; Fetch Metadata still proves
    // the browser requested its own origin. Explicit foreign origins stay denied.
    const allowedOrigin = req.headers.origin
      ? req.headers.origin === process.env.CORS_ORIGIN
      : req.headers['sec-fetch-site'] === 'same-origin';
    if (!allowedOrigin || !treeId.success || !connectionId.success) { res.sendStatus(403); return; }
    try { consumeRequestBudget('stream:' + (req.ip || req.socket.remoteAddress), 30); }
    catch { res.sendStatus(429); return; }
    const treeKey = treeId.data, clientId = connectionId.data;
    const headers = new Headers({ cookie: req.headers.cookie || '' });
    let registered = false, closed = false, running = false, last = '', lastRole = '';
    let lastCheck = 0;
    let pending: ReturnType<typeof setTimeout> | undefined;
    let timer: ReturnType<typeof setInterval> | undefined;
    let unsubscribe: (() => void) | undefined;
    const close = () => {
      if (closed) return;
      closed = true;
      if (timer) clearInterval(timer);
      if (pending) clearTimeout(pending);
      unsubscribe?.();
      if (registered) disconnectCollaborator(clientId);
      res.end();
    };
    const send = (value: unknown) => { if (!closed) res.write(`data: ${JSON.stringify(value)}\n\n`); };
    req.on('close', close);
    async function check() {
      if (running || closed || Date.now() - lastCheck < 500) return;
      if (res.writableLength > 64 * 1024) { close(); return; }
      running = true;
      lastCheck = Date.now();
      try {
        const session = await auth.api.getSession({ headers, query: { disableCookieCache: true } });
        if (!session) throw new Error('Session expired');
        const { tree, role } = await treeAccess(session.user.id, treeKey);
        if (closed) return;
        if (!registered) {
          connectCollaborator(clientId, { treeId: tree.id, userId: session.user.id, name: session.user.name, image: session.user.image || null });
          registered = true;
          res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' });
          res.flushHeaders();
        }
        if (role === 'viewer' && lastRole && lastRole !== role) selectCollaborativePerson(clientId, tree.id, session.user.id, null);
        lastRole = role;
        renewCollaborator(clientId);
        const visible = role === 'viewer' ? new Set(viewerDocument(tree.data).people.map(person => person.id)) : null;
        const presence = collaborationPresence(tree.id).filter(item => !visible || visible.has(item.personId));
        const state = JSON.stringify({ type: 'state', revision: tree.revision, role, presence });
        if (state !== last) { last = state; send(JSON.parse(state)); }
        else res.write(': heartbeat\n\n');
      } catch {
        if (registered) send({ type: 'revoked' }); else if (!res.headersSent) res.status(403);
        close();
      } finally { running = false; }
    }
    await check();
    if (!closed) { timer = setInterval(() => void check(), 1000); unsubscribe = onCollaborationActivity(treeKey, () => {
      if (pending || closed) return;
      pending = setTimeout(() => { pending = undefined; void check(); }, Math.max(0, 500 - (Date.now() - lastCheck)));
    }); }
  });
}
