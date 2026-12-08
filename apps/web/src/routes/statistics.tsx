import { createFileRoute, Link } from '@tanstack/react-router';
import { useEffect, useState } from 'react';
import { authClient } from '../auth/client';
import { getAccountTree } from '../auth/tree-api';
import { deleteGuestTree, loadGuestTree, touchGuestTree } from '../storage/guest-tree';
import { parseGedflowJson } from '../utils/gedflow-json';
import { TreeStatistics } from '../components/tree-statistics';
import type { Data } from '../types/data';
import { ArrowLeft } from 'lucide-react';

export const Route = createFileRoute('/statistics')({
  validateSearch: (search: Record<string, unknown>) => ({ treeId: typeof search.treeId === 'string' ? search.treeId : undefined }),
  component: StatisticsPage,
});

function StatisticsPage() {
  const { treeId } = Route.useSearch();
  const session = authClient.useSession();
  const [record, setRecord] = useState<{ data: Data; title: string; treeId: string; canReadHistory: boolean } | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    let active = true;
    if (treeId && treeId !== 'guest:current' && session.isPending) return;
    setLoading(true); setError(''); setRecord(null);
    void (async () => {
      if (treeId && treeId !== 'guest:current') {
        const tree = await getAccountTree(treeId);
        if (!tree) throw new Error('This tree is not available to your account.');
        return { data: parseGedflowJson(tree.data), title: tree.title, treeId: tree.id, canReadHistory: tree.role !== 'viewer' };
      }
      const guest = await loadGuestTree();
      return guest ? { data: guest.data, title: guest.title || 'Guest tree', treeId: 'guest:current', canReadHistory: false } : null;
    })().then(result => { if (active) setRecord(result); }).catch(cause => {
      if (active) setError(cause instanceof Error ? cause.message : 'The tree statistics could not be loaded.');
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [treeId, session.isPending, session.data?.user?.id]);
  useEffect(() => {
    if (record?.treeId !== 'guest:current') return;
    let active = true;
    const markActivity = () => { void touchGuestTree().catch(() => { /* Reads still enforce expiry when storage recovers. */ }); };
    const checkExpiry = () => { void loadGuestTree().then(guest => {
      if (active && !guest) { setRecord(null); setError('Guest data expired and was deleted after inactivity.'); }
    }).catch(() => { if (active) setError('Guest storage is unavailable. Return to the editor to reload the tree.'); }); };
    const warnBeforeClose = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ''; };
    const deleteOnPageHide = () => { void deleteGuestTree(); };
    const interval = window.setInterval(checkExpiry, 60_000);
    for (const event of ['pointerdown', 'keydown', 'touchstart']) window.addEventListener(event, markActivity);
    window.addEventListener('beforeunload', warnBeforeClose);
    window.addEventListener('pagehide', deleteOnPageHide);
    return () => {
      active = false; window.clearInterval(interval);
      for (const event of ['pointerdown', 'keydown', 'touchstart']) window.removeEventListener(event, markActivity);
      window.removeEventListener('beforeunload', warnBeforeClose);
      window.removeEventListener('pagehide', deleteOnPageHide);
    };
  }, [record?.treeId]);
  return <main className="account-page statistics-page">
    <header className="account-page-header"><Link to="/editor" search={{ treeId: record?.treeId || treeId }} className="account-back-button" aria-label="Back to editor" title="Back to editor"><ArrowLeft aria-hidden="true" /></Link><h1>{record?.title || 'Tree statistics'}</h1></header>
    {loading && <p role="status">Loading tree statistics…</p>}
    {error && <p className="account-page-error" role="alert">{error}</p>}
    {!loading && !error && !record && <p>No saved guest tree is available. Open the editor to create or import a tree, or open statistics from an account tree.</p>}
    {record && <section className="account-page-card"><TreeStatistics {...record} /></section>}
  </main>;
}
