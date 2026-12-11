import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useRouter } from '@tanstack/react-router';
import { callSharing, type SharingAccess as Access, type SharingRole as Role, type InvitationStatus } from '../auth/sharing-api';
import { copyTextToClipboard } from '../utils/clipboard';
import { ConfirmDialog } from './confirm-dialog';
import { SearchableSelect } from './searchable-select';
import './tree-sharing.css';

export function TreeSharing({ treeId, role }: { treeId: string; role: string }) {
  const [access, setAccess] = useState<Access | null>(null);
  const [maxUsers, setMaxUsers] = useState('1');
  const [inviteRole, setInviteRole] = useState<Role>('viewer');
  const [link, writeLink] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, writeMessage] = useState('');
  const [remove, writeRemove] = useState<Access['members'][number] | null>(null);
  const scope = `${treeId}:${role}`;
  const scopeRef = useRef(scope);
  scopeRef.current = scope;
  const busyRef = useRef(false);
  function setLink(value: string) { if (scopeRef.current === scope) writeLink(value); }
  function setMessage(value: string) { if (scopeRef.current === scope) writeMessage(value); }
  function setRemove(value: Access['members'][number] | null) { if (scopeRef.current === scope) writeRemove(value); }
  async function refresh() {
    const value = await callSharing<Access>('list', { treeId }, true);
    if (scopeRef.current === scope) setAccess(value);
  }
  useEffect(() => {
    let active = true;
    setAccess(null); setLink(''); setMessage(''); setRemove(null); setBusy(false); busyRef.current = false;
    if (role !== 'owner') return;
    const load = () => {
      if (!active || busyRef.current) return;
      void callSharing<Access>('list', { treeId }, true).then(value => {
        if (active) setAccess(value);
      }).catch(() => { if (active) setMessage('Sharing settings could not be loaded.'); });
    };
    load();
    const timer = window.setInterval(load, 10_000);
    return () => { active = false; window.clearInterval(timer); };
  }, [treeId, role]);
  async function perform(action: () => Promise<void>) {
    if (busyRef.current) return; busyRef.current = true; setBusy(true); setMessage('');
    try { await action(); if (scopeRef.current === scope) await refresh(); }
    catch (error) { if (scopeRef.current === scope) setMessage(error instanceof Error ? error.message : 'Sharing could not be updated.'); }
    finally { if (scopeRef.current === scope) { busyRef.current = false; setBusy(false); } }
  }
  async function invite(event: FormEvent) {
    event.preventDefault();
    await perform(async () => {
      const maximum = Number(maxUsers);
      if (!Number.isInteger(maximum) || maximum < 1 || maximum > 1000) throw new Error('Choose a maximum between 1 and 1000 people.');
      const result = await callSharing<{ token: string }>('invite', { treeId, maxUsers: maximum, role: inviteRole });
      if (scopeRef.current !== scope) return;
      setLink(`${window.location.origin}/account#invite=${encodeURIComponent(result.token)}`);
      setMessage('Link created. It expires in 7 days. Every request needs your approval before anyone gets access.');
    });
  }
  if (role !== 'owner') return <><p className="account-page-muted">Your role: {role === 'editor' ? 'Editor' : 'Viewer'}.</p><p className="account-page-muted">{role === 'editor' ? 'You can edit this tree and use its history. Only its owner manages sharing.' : 'Read-only view. Living people and people with unknown status are hidden. Photos, notes and full history are private.'}</p></>;
  return <div className="tree-sharing">
    <p className="account-page-muted">Share a link without knowing anyone’s email. People sign in and request access; only your approval grants access to this tree.</p>
    <form className="tree-sharing-form" onSubmit={event => void invite(event)}>
      <label className="account-auth-field">Maximum people<input type="number" min="1" max="1000" step="1" inputMode="numeric" required value={maxUsers} onChange={event => setMaxUsers(event.target.value)} disabled={busy} /><small>New and existing accounts count alike. Places are used on owner approval and are not restored when access is removed.</small></label>
      <label className="account-auth-field">Role<SearchableSelect searchable={false} value={inviteRole} onChange={event => setInviteRole(event.target.value as Role)} disabled={busy}><option value="viewer">Viewer · deceased people only</option><option value="editor">Editor · all people and history</option></SearchableSelect></label>
      <button className="control-button control-button-lime" disabled={busy}>Create invitation link</button>
    </form>
    {link && <div className="tree-sharing-link"><input aria-label="Invitation link" value={link} readOnly /><button type="button" className="control-button" onClick={() => void copyTextToClipboard(link).then(() => setMessage('Invitation link copied.')).catch(() => setMessage('Select and copy the invitation link.'))}>Copy link</button></div>}
    {message && <p className="account-page-muted" role="status">{message}</p>}
    {!access ? <p role="status">Loading access…</p> : <>
      <section className="tree-sharing-requests" aria-label="Access requests"><div className="tree-sharing-section-heading"><h3>Access requests <span>{access.requests.length}</span></h3><button type="button" className="control-button" disabled={busy} onClick={() => void perform(async () => {})}>Refresh</button></div>
        {access.requests.length === 0 ? <p className="account-page-muted">No requests waiting for approval.</p> : <ul className="tree-sharing-list">{access.requests.map(request => {
          const invitation = access.invitations.find(item => item.id === request.invitationId);
          return <li key={request.id}><div><strong>{request.name}</strong><small>{request.email}</small><small>{invitation?.role === 'editor' ? 'Editor · all people, photos, notes and history' : 'Viewer · deceased people only'}</small></div><div className="tree-sharing-request-actions"><button type="button" className="control-button control-button-lime" disabled={busy} aria-label={`Approve request from ${request.email}`} onClick={() => void perform(async () => { await callSharing('approveRequest', { treeId, requestId: request.id }); setMessage('Access approved. This person can now open the tree from their account.'); })}>Approve</button><button type="button" className="control-button" disabled={busy} aria-label={`Reject request from ${request.email}`} onClick={() => void perform(async () => { await callSharing('rejectRequest', { treeId, requestId: request.id }); setMessage('Request rejected. No access was granted.'); })}>Reject</button></div></li>;
        })}</ul>}
      </section>
      <h3>People with access</h3><ul className="tree-sharing-list">{access.members.map(member => <li key={member.userId}><div><strong>{member.name}</strong><small>{member.email}</small></div>{member.role === 'owner' ? <span>Owner</span> : <><SearchableSelect searchable={false} aria-label={`Role for ${member.email}`} value={member.role} disabled={busy} onChange={event => void perform(async () => { await callSharing('changeRole', { treeId, userId: member.userId, role: event.target.value }); setLink(''); })}><option value="viewer">Viewer</option><option value="editor">Editor</option></SearchableSelect><button type="button" className="control-button control-button-danger" disabled={busy} onClick={() => setRemove(member)}>Remove access</button></>}</li>)}</ul>
      <h3>Invitation links</h3>{access.invitations.length === 0 && <p className="account-page-muted">No active invitation links.</p>}<ul className="tree-sharing-list">{access.invitations.map(invite => <li key={invite.id}><div><strong>{invite.approvedUsers} / {invite.maxUsers} approved</strong><small>{invite.role === 'editor' ? 'Editor' : 'Viewer'} · Expires {new Date(invite.expiresAt).toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' })}{invite.approvedUsers >= invite.maxUsers && ' · Full'}</small></div><button type="button" className="control-button" disabled={busy} onClick={() => void perform(async () => { await callSharing('revokeInvitation', { treeId, id: invite.id }); setLink(''); })}>Revoke link</button></li>)}</ul>
    </>}
    <ConfirmDialog open={remove !== null} title="Remove access?" message={`${remove?.name || 'This person'} will no longer be able to load or change this tree. Previously downloaded copies cannot be recalled.`} confirmLabel="Remove access" busy={busy} onCancel={() => { if (!busy) setRemove(null); }} onConfirm={() => perform(async () => { if (remove) await callSharing('removeMember', { treeId, userId: remove.userId }); setRemove(null); })} />
  </div>;
}

export function TreeInvitationAcceptance({ signedIn }: { signedIn: boolean }) {
  const router = useRouter({ warn: false });
  const [token, setToken] = useState(() => readInvitationToken(router?.history.location.hash));
  const [status, setStatus] = useState<InvitationStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const mounted = useRef(true);
  const busyRef = useRef(false);
  const currentToken = useRef(token);
  const invitationGeneration = useRef(0);
  function changeToken(value: string | null) {
    if (currentToken.current === value) return;
    currentToken.current = value;
    invitationGeneration.current++;
    busyRef.current = false;
    setToken(value); setStatus(null); setBusy(false); setMessage('');
  }
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; invitationGeneration.current++; };
  }, []);
  useEffect(() => {
    const sync = () => changeToken(readInvitationToken());
    window.addEventListener('hashchange', sync);
    window.addEventListener('popstate', sync);
    // SPA history updates do not dispatch the browser's hashchange event.
    const unsubscribe = router?.history.subscribe(({ location }) => changeToken(readInvitationToken(location.hash)));
    return () => { window.removeEventListener('hashchange', sync); window.removeEventListener('popstate', sync); unsubscribe?.(); };
  }, [router]);
  useEffect(() => {
    if (!signedIn) { invitationGeneration.current++; busyRef.current = false; setStatus(null); setBusy(false); return; }
    if (status?.status !== 'pending' || !status.requestId) return;
    let active = true;
    const generation = invitationGeneration.current;
    const timer = window.setInterval(() => {
      if (busyRef.current) return;
      void callSharing<InvitationStatus>('requestStatus', { requestId: status.requestId }, true)
        .then(value => { if (active && mounted.current && invitationGeneration.current === generation) setStatus(value); }).catch(() => { /* Manual refresh remains available. */ });
    }, 10_000);
    return () => { active = false; window.clearInterval(timer); };
  }, [signedIn, status?.status, status?.requestId]);
  async function submit() {
    if (!token || busyRef.current || !signedIn) return;
    const generation = invitationGeneration.current;
    const isCurrent = () => mounted.current && invitationGeneration.current === generation;
    busyRef.current = true; setBusy(true); setMessage('');
    try {
      const value = status?.requestId
        ? await callSharing<InvitationStatus>('requestStatus', { requestId: status.requestId }, true)
        : await callSharing<InvitationStatus>('accept', { token });
      if (isCurrent()) setStatus(value);
    } catch (error) { if (isCurrent()) setMessage(error instanceof Error ? error.message : 'The invitation could not be checked.'); }
    finally { if (isCurrent()) { busyRef.current = false; setBusy(false); } }
  }
  if (!token) return null;
  const pending = status?.status === 'pending';
  const approved = status?.status === 'approved' && Boolean(status.treeId);
  return <section className="tree-invitation-notice" aria-label="Tree invitation"><h2>{approved ? 'Your access is approved' : pending ? 'Request sent' : 'Family tree invitation'}</h2><p>{!signedIn
    ? 'Sign in or create an account to request access. The owner must approve your request before you can open the tree.'
    : approved ? 'This tree is now linked to your account. You can open it here or find it in your family trees.'
    : pending ? 'Waiting for owner approval. You do not have access to the tree yet.'
    : status?.status === 'rejected' ? 'The owner rejected this request. No access was granted.'
    : status?.status === 'revoked' ? 'This request is no longer available. Ask the owner for a new invitation.'
    : 'Request access with your signed-in account. Your email must be verified; the link does not grant access without owner approval.'}</p>
    <div className="tree-invitation-actions">
    {signedIn && (!status || pending) && <button type="button" className="control-button control-button-lime" disabled={busy} onClick={() => void submit()}>{busy ? 'Please wait…' : pending ? 'Check status' : 'Request access'}</button>}
    {signedIn && approved && <button type="button" className="control-button control-button-lime" onClick={() => {
      if (!status.treeId) return;
      window.localStorage.setItem('gedflow-active-tree-id', status.treeId);
      forgetInvitation(); window.history.replaceState(null, '', '/account'); window.location.assign('/editor');
    }}>Open tree</button>}
    <button type="button" className="control-button" disabled={busy} onClick={() => { changeToken(null); forgetInvitation(); window.history.replaceState(null, '', '/account'); }}>Dismiss</button>
    </div>
    {message && <p role="alert">{message}</p>}
  </section>;
}

const pendingInvitationKey = 'gedflow-pending-invitation';
function readInvitationToken(fragment?: string) {
  if (typeof window === 'undefined') return null;
  const value = new URLSearchParams((fragment ?? window.location.hash).replace(/^#/, '')).get('invite');
  if (value && /^[A-Za-z0-9_-]{43}$/.test(value)) {
    try { window.sessionStorage.setItem(pendingInvitationKey, JSON.stringify({ token: value, expires: Date.now() + 7 * 86400_000 })); } catch { /* Reopening the link remains possible. */ }
    return value;
  }
  try {
    const saved = JSON.parse(window.sessionStorage.getItem(pendingInvitationKey) || 'null');
    if (typeof saved?.token === 'string' && /^[A-Za-z0-9_-]{43}$/.test(saved.token) && typeof saved.expires === 'number' && saved.expires > Date.now()) return saved.token as string;
    forgetInvitation();
  } catch { forgetInvitation(); }
  return null;
}
function forgetInvitation() {
  try { window.sessionStorage.removeItem(pendingInvitationKey); } catch { /* Dismiss still works without storage. */ }
}
