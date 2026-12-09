import { createFileRoute, Link, useNavigate } from '@tanstack/react-router';
import { ArrowLeft, Images, MapPinned, NotebookPen, History, Files } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { authClient } from '../auth/client';
import { getAccountTree, updateAccountTree } from '../auth/tree-api';
import { deleteGuestTree, isGuestTreeActive, loadGuestTree, saveGuestTree, touchGuestTree, updateGuestTreeData } from '../storage/guest-tree';
import { parseGedflowJson } from '../utils/gedflow-json';
import { emptyResearchData, readResearchData, researchDataSchema, pruneResearchPeople, sameResearchData, type ResearchData } from '@gedflow/api/domain/research';
import type { Data } from '../types/data';
import { ResearchGallery } from '../components/research-gallery';
import { ResearchMap } from '../components/research-map';
import { ResearchTimeline } from '../components/research-timeline';
import { ResearchNotebook } from '../components/research-notebook';
import { ResearchDocuments } from '../components/research-documents';
import { applyVitalPlaceCoordinates } from '../utils/research-geocoding';
import type { MapSearchResult } from '../utils/research-place-search';
import '../styles/research.css';
import '../styles/research-design.css';

const views = [
  { id: 'gallery', label: 'Galerie', icon: Images },
  { id: 'documents', label: 'Dokumente', icon: Files },
  { id: 'places', label: 'Orte', icon: MapPinned },
  { id: 'timeline', label: 'Zeitansicht', icon: History },
  { id: 'notes', label: 'Notizen', icon: NotebookPen },
] as const;
type View = typeof views[number]['id'];
export const Route = createFileRoute('/research')({
  validateSearch: (search: Record<string, unknown>) => ({
    treeId: typeof search.treeId === 'string' ? search.treeId : undefined,
    view: (views.some(view => view.id === search.view) ? search.view : 'gallery') as View,
  }),
  component: ResearchPage,
});

type ResearchTree = { data: Data; research: ResearchData; title: string; treeId: string; readOnly: boolean; mainId?: string };

function ResearchPage() {
  const { treeId, view } = Route.useSearch();
  const session = authClient.useSession();
  const navigate = useNavigate();
  const navigationRef = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const navigation = navigationRef.current;
    if (!navigation) return;
    let frame = 0;
    const update = () => {
      const selected = navigation.querySelector<HTMLElement>('a[aria-current="page"]');
      if (!selected?.offsetWidth) return;
      navigation.style.setProperty('--research-tab-x', `${selected.offsetLeft}px`);
      navigation.style.setProperty('--research-tab-y', `${selected.offsetTop}px`);
      navigation.style.setProperty('--research-tab-width', `${selected.offsetWidth}px`);
      navigation.style.setProperty('--research-tab-height', `${selected.offsetHeight}px`);
      if (!navigation.dataset.indicatorReady) frame = requestAnimationFrame(() => { navigation.dataset.indicatorReady = 'true'; });
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(navigation);
    navigation.querySelectorAll('a').forEach(link => observer.observe(link));
    return () => { observer.disconnect(); cancelAnimationFrame(frame); };
  }, [view]);
  const [record, setRecord] = useState<ResearchTree | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const scope = `${treeId || 'guest:current'}:${session.data?.user?.id || ''}`;
  const [loadedScope, setLoadedScope] = useState('');
  const currentScope = useRef(scope);
  currentScope.current = scope;
  const saveInProgress = useRef(false);
  const visibleRecord = loadedScope === scope ? record : null;
  const latestRecord = useRef(visibleRecord); latestRecord.current = visibleRecord;

  useEffect(() => {
    let active = true;
    setRecord(null); setLoading(true); setSaving(false); setError(''); setNotice('');
    if (treeId && treeId !== 'guest:current' && session.isPending) return;
    void (async (): Promise<ResearchTree | null> => {
      if (treeId && treeId !== 'guest:current') {
        if (!session.data?.user) throw new Error('Melde dich an, um diesen Stammbaum zu öffnen.');
        const tree = await getAccountTree(treeId);
        if (!tree) throw new Error('Dieser Stammbaum ist für dein Konto nicht verfügbar.');
        return { data: parseGedflowJson(tree.data), research: readResearchData(tree.data), title: tree.title,
          treeId: tree.id, readOnly: tree.role === 'viewer' };
      }
      const guest = await loadGuestTree();
      return guest ? { data: guest.data, research: guest.research || emptyResearchData(), title: guest.title || 'Gast-Stammbaum',
        treeId: 'guest:current', readOnly: false, mainId: guest.mainId } : null;
    })().then(next => { if (active) { setRecord(next); setLoadedScope(scope); } })
      .catch(cause => { if (active) setError(cause instanceof Error ? cause.message : 'Der Stammbaum konnte nicht geladen werden.'); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [scope, session.isPending]);

  useEffect(() => {
    if (visibleRecord?.treeId !== 'guest:current') return;
    let active = true;
    const activity = () => { void touchGuestTree().catch(() => {}); };
    const warnBeforeClose = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ''; };
    const deleteOnPageHide = () => { void deleteGuestTree(); };
    const timer = window.setInterval(() => { void isGuestTreeActive().then(guestActive => {
      if (active && !guestActive) { setRecord(null); setError('Die Gastdaten sind nach Inaktivität abgelaufen.'); }
    }).catch(() => { if (active) setError('Der Gastspeicher ist nicht verfügbar. Öffne den Editor erneut.'); }); }, 60_000);
    window.addEventListener('pointerdown', activity); window.addEventListener('keydown', activity);
    window.addEventListener('beforeunload', warnBeforeClose); window.addEventListener('pagehide', deleteOnPageHide);
    return () => { active = false; window.clearInterval(timer);
      window.removeEventListener('pointerdown', activity); window.removeEventListener('keydown', activity);
      window.removeEventListener('beforeunload', warnBeforeClose); window.removeEventListener('pagehide', deleteOnPageHide); };
  }, [visibleRecord?.treeId]);

  async function saveResearch(research: ResearchData) {
    if (!visibleRecord || visibleRecord.readOnly || saveInProgress.current) throw new Error('Änderungen sind momentan nicht möglich.');
    const snapshot = visibleRecord;
    const savedResearch = pruneResearchPeople(researchDataSchema.parse(research), snapshot.data.map(person => person.id));
    const saveScope = scope;
    saveInProgress.current = true; setSaving(true); setError(''); setNotice('');
    try {
      if (snapshot.treeId === 'guest:current') {
        const latest = await loadGuestTree();
        if (!latest) throw new Error('Die Gastdaten sind abgelaufen. Öffne den Editor erneut.');
        if (!sameResearchData(latest.research || emptyResearchData(), snapshot.research)) {
          throw new Error('Die Forschungsdaten wurden inzwischen geändert. Lade die Seite neu.');
        }
        await saveGuestTree(latest.data, latest.mainId, undefined, 'update_tree', latest.title, latest.relationshipTypes, savedResearch);
      } else {
        const result = await updateAccountTree(snapshot.treeId, snapshot.data, snapshot.title, 'update_tree', undefined, savedResearch);
        if (!result.updated) throw new Error('Die Änderungen konnten nicht gespeichert werden.');
      }
      if (currentScope.current === saveScope) { setRecord({ ...snapshot, research: savedResearch }); setNotice('Gespeichert'); }
    } catch (cause) {
      if (currentScope.current === saveScope) setError(cause instanceof Error ? cause.message : 'Speichern fehlgeschlagen.');
      throw cause;
    } finally { saveInProgress.current = false; if (currentScope.current === saveScope) setSaving(false); }
  }

  async function savePlaceCoordinates(place: string, coordinates: MapSearchResult) {
    const snapshot = latestRecord.current;
    const saveScope = scope;
    if (!snapshot || snapshot.readOnly || saveInProgress.current || currentScope.current !== saveScope) throw new Error('Die Koordinaten können momentan nicht gespeichert werden.');
    saveInProgress.current = true; setSaving(true);
    try {
      if (snapshot.treeId === 'guest:current') {
        const latest = await updateGuestTreeData(data => {
          if (currentScope.current !== saveScope) throw new Error('Der geöffnete Stammbaum wurde gewechselt.');
          return applyVitalPlaceCoordinates(data, place, coordinates);
        });
        if (currentScope.current === saveScope) setRecord({ ...snapshot, data: latest.data, research: latest.research || emptyResearchData(), title: latest.title || snapshot.title });
      } else {
        const latest = await getAccountTree(snapshot.treeId);
        if (!latest || latest.role === 'viewer' || currentScope.current !== saveScope) throw new Error('Der Stammbaum ist nicht mehr zum Bearbeiten verfügbar.');
        const data = parseGedflowJson(latest.data);
        const next = applyVitalPlaceCoordinates(data, place, coordinates);
        if (next.some((person, index) => person !== data[index])) {
          const result = await updateAccountTree(snapshot.treeId, next, latest.title);
          if (!result.updated) throw new Error('Die Koordinaten konnten nicht gespeichert werden.');
        }
        if (currentScope.current === saveScope) setRecord({ ...snapshot, data: next, title: latest.title, research: readResearchData(latest.data) });
      }
      if (currentScope.current === saveScope) setNotice('Ortskoordinaten gespeichert');
    } finally { saveInProgress.current = false; if (currentScope.current === saveScope) setSaving(false); }
  }

  const onPersonSelect = (personId: string) => { void navigate({ to: '/editor', search: { treeId: visibleRecord?.treeId || treeId, personId } }); };
  const common = visibleRecord && { data: visibleRecord.data, research: visibleRecord.research, onPersonSelect };
  return <main className="account-page research-page" data-select-popup-root="">
    <header className="account-page-header">
      <Link to="/editor" search={{ treeId: visibleRecord?.treeId || treeId }} className="account-back-button" aria-label="Zurück zum Editor" title="Zurück zum Editor"><ArrowLeft aria-hidden="true" /></Link>
      <div><h1>{visibleRecord?.title || 'Familienforschung'}</h1><p className="research-page-subtitle">Bilder bewahren. Lebenswege entdecken. Geschichten festhalten.</p></div>
      {visibleRecord?.readOnly && <span className="research-readonly">Nur ansehen</span>}
    </header>
    <nav ref={navigationRef} className="research-navigation" aria-label="Forschungsbereiche">
      <span className="research-navigation-indicator" aria-hidden="true" />
      {views.map(({ id, label, icon: Icon }) => <Link key={id} to="/research" search={{ treeId, view: id }} aria-current={id === view ? 'page' : undefined}><Icon aria-hidden="true" /><span>{label}</span></Link>)}
    </nav>
    {loading && <p role="status">Stammbaum wird geladen…</p>}
    {error && <p className="account-page-error" role="alert">{error}</p>}
    <div role="status" className="research-save-status">{saving ? 'Wird gespeichert…' : notice}</div>
    {!loading && !error && !visibleRecord && <section className="research-start" aria-labelledby="research-start-title">
      <div className="research-start-intro">
        <div className="research-start-copy">
          <h2 id="research-start-title">Noch kein Stammbaum geöffnet</h2>
          <p>Jedes Bild, jeder Ort und jede Geschichte gehört zu deiner Familie. Öffne zuerst einen Stammbaum im Editor oder importiere dort eine Datei.</p>
          <Link to="/editor" className="control-button research-primary">Editor öffnen</Link>
          <small>Deine Forschung wird mit dem geöffneten Stammbaum verknüpft.</small>
        </div>
        <div className="research-start-illustration" aria-hidden="true">
          <svg viewBox="0 0 280 150" fill="none"><path d="M140 36v40M50 116V76h180v40M140 76v40" /><circle cx="140" cy="28" r="8" /><circle cx="50" cy="124" r="8" /><circle cx="140" cy="124" r="8" /><circle cx="230" cy="124" r="8" /></svg>
          <span><Images /><MapPinned /><NotebookPen /></span>
        </div>
      </div>
      <ul className="research-start-features" aria-label="Das kannst du erforschen">
        {views.map(({ id, label, icon: Icon }) => <li key={id}><Icon aria-hidden="true" /><div><strong>{label}</strong><p>{{ gallery: 'Familienbilder bewahren', documents: 'Quellen und Belege sammeln', places: 'Lebenswege auf der Karte', timeline: 'Geschichte im Zeitverlauf', notes: 'Entdeckungen festhalten' }[id]}</p></div></li>)}
      </ul>
    </section>}
    {common && visibleRecord && <section className="research-workspace" aria-label={views.find(item => item.id === view)?.label} aria-busy={saving}>
      {view === 'gallery' && <ResearchGallery {...common} readOnly={visibleRecord.readOnly} onChange={saveResearch} />}
      {view === 'documents' && <ResearchDocuments {...common} readOnly={visibleRecord.readOnly} onChange={saveResearch} />}
      {view === 'places' && <ResearchMap {...common} onPlaceCoordinates={visibleRecord.readOnly ? undefined : savePlaceCoordinates} />}
      {view === 'timeline' && <ResearchTimeline {...common} onPlaceCoordinates={visibleRecord.readOnly ? undefined : savePlaceCoordinates} />}
      {view === 'notes' && <ResearchNotebook {...common} readOnly={visibleRecord.readOnly} onChange={saveResearch} />}
    </section>}
  </main>;
}
