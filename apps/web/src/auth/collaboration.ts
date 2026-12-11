import { useEffect, useRef, useState } from 'react';
import type { Presence } from '@gedflow/api/services/collaboration';
const serverUrl = (import.meta.env.VITE_SERVER_URL as string | undefined) || 'http://localhost:3000';
type CollaborationSource = { treeId: string; userId: string };
export function useCollaboration(treeId: string | null, userId: string | undefined, selected: string | null, viewer: boolean,
  beforeSelect: () => Promise<unknown>, onChange: (revision: number, role: string, source: CollaborationSource) => Promise<void>, onRevoked: (source: CollaborationSource) => void, ready = true) {
  const [connectionId] = useState(() => crypto.randomUUID());
  const [connected, setConnected] = useState(false);
  const [presence, setPresence] = useState<Presence[]>([]);
  const [held, setHeld] = useState<string | null>(null);
  const callbacks = useRef({ beforeSelect, onChange, onRevoked });
  const otherSelection = presence.filter(item => item.personId === selected && item.userId !== userId).map(item => item.userId).sort().join(',');
  callbacks.current = { beforeSelect, onChange, onRevoked };
  useEffect(() => {
    if (!ready || !treeId || !userId) return;
    const source = { treeId, userId };
    let disposed = false;
    const stream = new EventSource(`${serverUrl}/collaboration/${treeId}?connection=${connectionId}`, { withCredentials: true });
    stream.onmessage = event => {
      if (disposed) return;
      const message = JSON.parse(event.data);
      if (message.type === 'revoked') { stream.close(); setConnected(false); setHeld(null); setPresence([]); callbacks.current.onRevoked(source); return; }
      if (message.type === 'state') { setConnected(true); setPresence(message.presence); void callbacks.current.onChange(message.revision, message.role, source); }
    };
    stream.onerror = () => { setConnected(false); setHeld(null); };
    return () => { disposed = true; stream.close(); setConnected(false); setHeld(null); setPresence([]); };
  }, [treeId, userId, connectionId, ready]);
  useEffect(() => {
    setHeld(null);
    if (!ready || !treeId || !connected || viewer) return;
    let cancelled = false;
    let running = false;
    const claim = async () => {
      if (running || cancelled) return;
      running = true;
      try {
      await callbacks.current.beforeSelect();
      if (cancelled) return;
      const response = await fetch(`${serverUrl}/trpc/collaboration.select`, { method: 'POST', credentials: 'include',
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ treeId, connectionId, personId: selected }) });
      if (!cancelled) setHeld(response.ok ? selected : null);
      } catch { if (!cancelled) setHeld(null); } finally { running = false; }
    };
    void claim();
    const heartbeat = window.setInterval(() => void claim(), 10_000);
    return () => { cancelled = true; window.clearInterval(heartbeat); };
  }, [selected, treeId, connected, viewer, connectionId, otherSelection, ready]);
  return { presence, connected, canEditSelected: !treeId || (ready && connected && !viewer && (!selected || held === selected)) };
}
