import { Link, useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import { Images, MapPinned, NotebookPen } from 'lucide-react';
export function OpenResearchLink({ treeId, onOpen }: { treeId?: string; onOpen?: () => Promise<string> }) {
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  return <Link to="/research" search={{ treeId, view: 'gallery' }} className="open-research-link" aria-busy={busy} onClick={onOpen ? event => {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    void onOpen().then(id => navigate({ to: '/research', search: { treeId: id, view: 'gallery' } })).catch(() => {}).finally(() => setBusy(false));
  } : undefined}>
    <span className="open-research-icons" aria-hidden="true"><Images /><MapPinned /><NotebookPen /></span>
    <span><strong>Familienforschung</strong><small>{busy ? 'Wird vorbereitet…' : 'Galerie, Orte, Zeitansicht und Notizen'}</small></span>
  </Link>;
}
