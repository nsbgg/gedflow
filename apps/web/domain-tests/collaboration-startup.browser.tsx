import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { useCollaboration } from '../src/auth/collaboration';

export async function checkCollaborationStartup() {
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host), OriginalSource = window.EventSource;
  const sources: { onmessage: ((event: MessageEvent) => void) | null; close: () => void }[] = [];
  class Source {
    onmessage: ((event: MessageEvent) => void) | null = null;
    onerror: (() => void) | null = null;
    constructor() { sources.push(this); }
    close() {}
  }
  window.EventSource = Source as unknown as typeof EventSource;
  let canEdit = true;
  function Harness({ ready }: { ready: boolean }) {
    canEdit = useCollaboration('00000000-0000-4000-8000-000000000001', 'synthetic-user', null, false,
      async () => {}, async () => {}, () => {}, ready).canEditSelected;
    return null;
  }
  try {
    flushSync(() => root.render(<Harness ready={false} />));
    await new Promise(resolve => setTimeout(resolve, 0));
    if (sources.length || canEdit) throw Error('Initial account restoration must finish before collaboration connects or enables editing');
    flushSync(() => root.render(<Harness ready />));
    await new Promise(resolve => setTimeout(resolve, 0));
    if (sources.length !== 1) throw Error('Connect exactly once after the account document is loaded');
    return ['No live connection during account restoration', 'No editing before ready', 'One connection after restoration'];
  } finally { flushSync(() => root.unmount()); host.remove(); window.EventSource = OriginalSource; }
}
