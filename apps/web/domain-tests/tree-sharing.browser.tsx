import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { TreeSharing, TreeInvitationAcceptance } from '../src/components/tree-sharing';

/** Synthetic UI fixture: no accounts or real tree records are read/written. */
export function mountSharingCheck(mode: 'owner' | 'invitation') {
  const host = document.createElement('main');
  host.className = 'account-page';
  host.style.cssText = 'position:fixed;inset:0;z-index:10001;overflow:auto;background:var(--gf-ground,#151715);padding:24px';
  document.body.append(host);
  const root = createRoot(host);
  const originalFetch = window.fetch;
  const originalUrl = location.href;
  const calls: Array<{ procedure: string; input: Record<string, unknown> }> = [];
  const treeId = '00000000-0000-4000-8000-000000000001';
  let approved = false;
  let created = false;
  const token = 'a'.repeat(43);
  window.fetch = async (input, init) => {
    const url = new URL(String(input), location.href);
    if (!url.pathname.includes('/trpc/sharing.')) return originalFetch(input, init);
    const procedure = url.pathname.split('sharing.')[1]!;
    const payload = JSON.parse(init?.body as string || url.searchParams.get('input') || '{}');
    calls.push({ procedure, input: payload });
    const role = 'editor';
    let data: unknown;
    if (procedure === 'list') data = {
      members: [{ userId: 'owner', name: 'Owner', email: 'owner@example.test', role: 'owner' }, ...(approved ? [{ userId: 'guest', name: 'Invited relative', email: 'relative@example.test', role }] : [])],
      invitations: created ? [{ id: 'invite-1', role, maxUsers: 3, approvedUsers: approved ? 1 : 0, expiresAt: '2027-01-01T00:00:00Z' }] : [],
      requests: approved ? [] : [{ id: 'request-1', invitationId: 'invite-1', userId: 'guest', name: 'Invited relative', email: 'relative@example.test', status: 'pending', createdAt: '2026-12-11T00:00:00Z' }],
    };
    else if (procedure === 'invite') { created = true; data = { token }; }
    else if (procedure === 'approveRequest') { approved = true; data = { approved: true, treeId, role }; }
    else if (procedure === 'accept' || procedure === 'requestStatus') data = approved ? { requestId: 'request-1', status: 'approved', treeId, role } : { requestId: 'request-1', status: 'pending' };
    else data = { updated: true };
    return new Response(JSON.stringify({ result: { data } }), { headers: { 'content-type': 'application/json' } });
  };
  if (mode === 'invitation') history.replaceState(null, '', `${location.pathname}#invite=${token}`);
  flushSync(() => root.render(<section className="account-page-card"><h1>{mode === 'owner' ? 'Sharing' : 'Invitation'}</h1>{mode === 'owner' ? <TreeSharing treeId={treeId} role="owner" /> : <TreeInvitationAcceptance signedIn />}</section>));
  return {
    calls,
    approveExternally() { approved = true; },
    assertPending() {
      if (!host.textContent?.includes('owner approval')) throw new Error('Pending requests need an explicit owner-approval explanation');
      if (host.querySelector('button')?.textContent === 'Open tree') throw new Error('Pending requests must not open a tree');
      return true;
    },
    dispose() { flushSync(() => root.unmount()); host.remove(); window.fetch = originalFetch; history.replaceState(null, '', originalUrl); sessionStorage.removeItem('gedflow-pending-invitation'); },
  };
}
