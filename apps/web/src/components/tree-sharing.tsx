import { useEffect, useState, type FormEvent } from 'react';
import { callSharing } from '../auth/sharing-api';
import { copyTextToClipboard } from '../utils/clipboard';
import { ConfirmDialog } from './confirm-dialog';
import { SearchableSelect } from './searchable-select';

type Role = 'viewer' | 'editor';
type Access = { members: { userId: string; name: string; email: string; role: Role | 'owner' }[];
  invitations: { id: string; email: string; role: Role; expiresAt: string }[] };
export function TreeSharing({ treeId, role }: { treeId: string; role: string }) {
  const [access, setAccess] = useState<Access | null>(null);
  const [email, setEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<Role>('viewer');
  const [link, setLink] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [remove, setRemove] = useState<Access['members'][number] | null>(null);
  async function refresh() { setAccess(await callSharing<Access>('list', { treeId }, true)); }
  useEffect(() => { if (role === 'owner') void refresh().catch(() => setMessage('Sharing settings could not be loaded.')); }, [treeId, role]);
  async function perform(action: () => Promise<void>) {
    if (busy) return; setBusy(true); setMessage('');
    try { await action(); await refresh(); } catch (error) { setMessage(error instanceof Error ? error.message : 'Sharing could not be updated.'); }
    finally { setBusy(false); }
  }
  async function invite(event: FormEvent) {
    event.preventDefault();
    await perform(async () => {
      const result = await callSharing<{ token: string }>('invite', { treeId, email: email.trim(), role: inviteRole });
      setLink(`${window.location.origin}/account#invite=${encodeURIComponent(result.token)}`); setEmail('');
      setMessage('Invitation created. Copy the link and send it to the invited person. It expires in 7 days.');
    });
  }
  if (role !== 'owner') return <><p className="account-page-muted">Your role: {role === 'editor' ? 'Editor' : 'Viewer'}.</p><p className="account-page-muted">{role === 'editor' ? 'You can edit this tree and use its history. Only its owner manages sharing.' : 'Read-only view. Living people and people with unknown status are hidden. Photos, notes and full history are private.'}</p></>;
  return <div className="tree-sharing">
    <p className="account-page-muted">Invite a verified email address. Viewers see deceased people only; editors can see and change all people, including living people.</p>
    <form className="tree-sharing-form" onSubmit={event => void invite(event)}>
      <label className="account-auth-field">Email address<input type="email" autoComplete="off" required maxLength={254} value={email} onChange={event => setEmail(event.target.value)} disabled={busy} /></label>
      <label className="account-auth-field">Role<SearchableSelect searchable={false} value={inviteRole} onChange={event => setInviteRole(event.target.value as Role)} disabled={busy}><option value="viewer">Viewer · deceased people only</option><option value="editor">Editor · all people and history</option></SearchableSelect></label>
      <button className="control-button control-button-lime" disabled={busy}>Create invitation</button>
    </form>
    {link && <div className="tree-sharing-link"><input aria-label="Invitation link" value={link} readOnly /><button type="button" className="control-button" onClick={() => void copyTextToClipboard(link).then(() => setMessage('Invitation link copied.')).catch(() => setMessage('Select and copy the invitation link.'))}>Copy link</button></div>}
    {message && <p className="account-page-muted" role="status">{message}</p>}
    {!access ? <p role="status">Loading access…</p> : <>
      <h3>People with access</h3><ul className="tree-sharing-list">{access.members.map(member => <li key={member.userId}><div><strong>{member.name}</strong><small>{member.email}</small></div>{member.role === 'owner' ? <span>Owner</span> : <><SearchableSelect searchable={false} aria-label={`Role for ${member.email}`} value={member.role} disabled={busy} onChange={event => void perform(async () => { await callSharing('changeRole', { treeId, userId: member.userId, role: event.target.value }); setLink(''); })}><option value="viewer">Viewer</option><option value="editor">Editor</option></SearchableSelect><button type="button" className="control-button control-button-danger" disabled={busy} onClick={() => setRemove(member)}>Remove access</button></>}</li>)}</ul>
      <h3>Pending invitations</h3>{access.invitations.length === 0 && <p className="account-page-muted">No pending invitations.</p>}<ul className="tree-sharing-list">{access.invitations.map(invite => <li key={invite.id}><div><strong>{invite.email}</strong><small>{invite.role} · Expires {new Date(invite.expiresAt).toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' })}</small></div><button type="button" className="control-button" disabled={busy} onClick={() => void perform(async () => { await callSharing('revokeInvitation', { treeId, id: invite.id }); setLink(''); })}>Revoke invitation</button></li>)}</ul>
    </>}
    <ConfirmDialog open={remove !== null} title="Remove access?" message={`${remove?.name || 'This person'} will no longer be able to load or change this tree. Previously downloaded copies cannot be recalled.`} confirmLabel="Remove access" busy={busy} onCancel={() => { if (!busy) setRemove(null); }} onConfirm={() => perform(async () => { if (remove) await callSharing('removeMember', { treeId, userId: remove.userId }); setRemove(null); })} />
  </div>;
}

export function TreeInvitationAcceptance({ signedIn }: { signedIn: boolean }) {
  const [token, setToken] = useState(() => new URLSearchParams(window.location.hash.slice(1)).get('invite'));
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  if (!token) return null;
  return <section className="tree-invitation-notice" aria-label="Tree invitation"><h2>Family tree invitation</h2><p>{signedIn ? 'Accept using the invited account with a verified email address.' : 'Sign in with the invited account first. If sign-in redirects for 2FA, open the invitation link again afterwards.'}</p>
    {signedIn && <button type="button" className="control-button control-button-lime" disabled={busy} onClick={() => { setBusy(true); void callSharing<{ treeId: string }>('accept', { token }).then(result => { window.history.replaceState(null, '', '/account'); window.localStorage.setItem('gedflow-active-tree-id', result.treeId); window.location.assign('/editor'); }).catch(error => { setMessage(String(error.message)); setBusy(false); }); }}>Accept invitation</button>}
    <button type="button" className="control-button" disabled={busy} onClick={() => { setToken(null); window.history.replaceState(null, '', '/account'); }}>Dismiss</button>
    {message && <p role="alert">{message}</p>}
  </section>;
}
