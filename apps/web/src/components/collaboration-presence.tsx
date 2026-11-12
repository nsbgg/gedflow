import { useEffect, useId, useRef, useState } from 'react';
import { Eye, Pencil, X } from 'lucide-react';
import { createPortal } from 'react-dom';
import type { Presence } from '@gedflow/api/services/collaboration';
import { AccountAvatar } from './account-avatar';
import { ConfirmDialog } from './confirm-dialog';
import { callSharing } from '../auth/sharing-api';

export function CollaborationPresence({ container, presence, userId, owner, treeId }: {
  container: HTMLElement | null; presence: Presence[]; userId: string | undefined; owner: boolean; treeId: string;
}) {
  const [targets, setTargets] = useState<HTMLElement[]>([]);
  const [member, setMember] = useState<Presence | null>(null);
  useEffect(() => {
    if (!container) return;
    const update = () => {
      const cards = [...container.querySelectorAll<HTMLElement>('.card[data-id]')];
      setTargets(previous => previous.length === cards.length && previous.every((item, index) => item === cards[index]) ? previous : cards);
    };
    update(); const observer = new MutationObserver(update); observer.observe(container, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [container]);
  return <>{targets.map(card => {
    const people = presence.filter(item => item.personId === card.dataset.id && item.userId !== userId);
    const unique = people.filter((item, index) => people.findIndex(other => other.userId === item.userId) === index);
    return unique.length ? createPortal(<div className="collaboration-card-presence">{unique.map(person => <button type="button" key={person.userId}
      title={person.name} aria-label={`${person.name} is editing this person`} onClick={event => { event.stopPropagation(); if (owner) setMember(person); }}>
      <AccountAvatar user={{ id: person.userId, name: person.name, image: person.image }} size={28} alt={person.name} />
    </button>)}</div>, card) : null;
  })}{member && owner && <CollaboratorDialog treeId={treeId} member={member} onClose={() => setMember(null)} />}</>;
}

function CollaboratorDialog({ treeId, member, onClose }: { treeId: string; member: Presence; onClose: () => void }) {
  const roleName = useId();
  const panel = useRef<HTMLElement>(null);
  const returnFocus = useRef(document.activeElement as HTMLElement | null);
  const [details, setDetails] = useState<{ name: string; email: string; role: string } | null>(null);
  const [role, setRole] = useState('viewer');
  const [busy, setBusy] = useState(false), [confirm, setConfirm] = useState(false), [error, setError] = useState('');
  useEffect(() => () => { if (returnFocus.current?.isConnected) returnFocus.current.focus({ preventScroll: true }); }, []);
  useEffect(() => {
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape' && !busy && !confirm) onClose(); };
    document.addEventListener('keydown', escape);
    return () => document.removeEventListener('keydown', escape);
  }, [busy, confirm, onClose]);
  useEffect(() => { void callSharing<{ members: { userId: string; name: string; email: string; role: string }[] }>('list', { treeId }, true)
    .then(result => { const value = result.members.find(item => item.userId === member.userId); if (value) { setDetails(value); setRole(value.role); } else setError('This person no longer has access.'); })
    .catch(() => setError('Access settings could not be loaded.')); }, [treeId, member.userId]);
  async function perform(remove: boolean) {
    setBusy(true); setError('');
    try { await callSharing(remove ? 'removeMember' : 'changeRole', { treeId, userId: member.userId, ...(!remove ? { role } : {}) }); onClose(); }
    catch { setError('Access could not be updated.'); } finally { setBusy(false); }
  }
  return createPortal(<div className="app-dialog-backdrop" onMouseDown={event => { if (event.target === event.currentTarget && !busy && !confirm) onClose(); }}><section ref={panel} className="app-dialog collaboration-member-dialog" role="dialog" aria-modal="true" aria-label="Collaborator access" onKeyDown={event => {
    if (event.key !== 'Tab' || confirm) return;
    const controls = [...(panel.current?.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled)') || [])];
    const first = controls[0], last = controls.at(-1);
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
  }}>
    <header className="collaboration-member-heading">
      <AccountAvatar user={{ id: member.userId, name: member.name, image: member.image }} size={52} alt="" />
      <div><h2>{details?.name || member.name}</h2><p>{details?.email || 'Loading account details…'}</p></div>
      <button type="button" className="collaboration-dialog-close" disabled={busy} onClick={onClose} aria-label="Close collaborator access" autoFocus><X size={18} /></button>
    </header>
    {details && (details.role === 'owner' ? <p className="collaboration-owner-note">Owner · full access to this family tree.</p> : <fieldset className="collaboration-role-options" disabled={busy}>
      <legend>Tree access</legend>
      <label className={`collaboration-role-choice${role === 'viewer' ? ' is-selected' : ''}`}><Eye size={20} aria-hidden="true" /><span><strong>Viewer</strong><small>View deceased people. No editing or history.</small></span><input type="radio" name={roleName} value="viewer" checked={role === 'viewer'} onChange={() => setRole('viewer')} /></label>
      <label className={`collaboration-role-choice${role === 'editor' ? ' is-selected' : ''}`}><Pencil size={20} aria-hidden="true" /><span><strong>Editor</strong><small>View and edit everyone, including living people.</small></span><input type="radio" name={roleName} value="editor" checked={role === 'editor'} onChange={() => setRole('editor')} /></label>
    </fieldset>)}
    {error && <p className="collaboration-dialog-error" role="alert">{error}</p>}<div className="app-dialog-actions collaboration-member-actions">
      {details && details.role !== 'owner' && <button className="control-button control-button-danger" disabled={busy} onClick={() => setConfirm(true)}>Remove access</button>}
      <button className="control-button" disabled={busy} onClick={onClose}>Cancel</button>
      {details && details.role !== 'owner' && <button className="control-button control-button-lime" disabled={busy || role === details.role} onClick={() => void perform(false)}>{busy ? 'Saving…' : 'Save access'}</button>}
    </div><ConfirmDialog open={confirm} title="Remove access?" message={`${member.name} will no longer have access to this tree. Downloaded copies cannot be recalled.`} confirmLabel="Remove access" busy={busy} onCancel={() => setConfirm(false)} onConfirm={() => perform(true)} />
  </section></div>, document.body);
}
