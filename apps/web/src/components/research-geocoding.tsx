import { useEffect, useMemo, useRef, useState } from 'react';
import type { Data } from '../types/data';
import { missingVitalPlaces, rankVitalPlaceResults } from '../utils/research-geocoding';
import type { MapSearchResult } from '../utils/research-place-search';
import { searchGenealogyPlace } from '../utils/research-geocoding-search';
import { ResearchPlaceResolution } from './research-place-resolution';
import { Pencil } from 'lucide-react';
import { ResearchPlaceReferences } from './research-place-references';

export type ResolveVitalPlace = (place: string, result: MapSearchResult) => Promise<void>;

export function ResearchGeocoding({ data, enabled, onResolve, onPersonSelect }: { data: Data; enabled: boolean; onResolve: ResolveVitalPlace; onPersonSelect?: (id: string) => void }) {
  const missing = useMemo(() => missingVitalPlaces(data), [data]);
  const signature = JSON.stringify(missing);
  const attempted = useRef(new Set<string>());
  const resolveRef = useRef(onResolve); resolveRef.current = onResolve;
  const [unresolved, setUnresolved] = useState<Record<string, MapSearchResult[]>>({});
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const [choosing, setChoosing] = useState(false);
  const [editingPlace, setEditingPlace] = useState<string | null>(null);
  const editorHost = useRef<HTMLDivElement | null>(null);
  function cancelEditing() {
    setEditingPlace(null);
    requestAnimationFrame(() => editorHost.current?.querySelector<HTMLButtonElement>('.research-geocoding-edit')?.focus());
  }

  useEffect(() => {
    if (!enabled || editingPlace) return;
    let active = true;
    let inFlight: string | undefined;
    const controller = new AbortController();
    const places: string[] = JSON.parse(signature);
    void (async () => {
      for (const place of places) {
        if (!active || attempted.current.has(place)) continue;
        attempted.current.add(place);
        inFlight = place;
        setMessage(`Koordinaten werden gesucht: ${place}`); setError('');
        try {
          const { results, requiresReview } = await searchGenealogyPlace(place, controller.signal);
          if (!active) return;
          if (results.length === 1 && !requiresReview) await resolveRef.current(place, results[0]!);
          else setUnresolved(previous => ({ ...previous, [place]: results }));
          inFlight = undefined;
        } catch (cause) {
          if (!active) { attempted.current.delete(place); return; }
          setError(cause instanceof Error ? cause.message : 'Die Ortszuordnung ist momentan nicht verfügbar.');
          break;
        }
      }
      if (active) setMessage('');
    })();
    return () => { active = false; if (inFlight) attempted.current.delete(inFlight); controller.abort(); };
  }, [enabled, signature, retry, editingPlace]);

  async function choose(place: string, result: MapSearchResult) {
    if (choosing) return;
    setChoosing(true); setError('');
    try { await onResolve(place, result); setEditingPlace(null); setUnresolved(previous => { const next = { ...previous }; delete next[place]; return next; }); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Die Koordinaten konnten nicht gespeichert werden.'); }
    finally { setChoosing(false); }
  }
  if (!enabled || (!missing.length && !error)) return null;
  const choices = Object.entries(unresolved).filter(([place]) => missing.includes(place));
  return <section className="research-geocoding" aria-label="Automatische Ortszuordnung">
    <p role="status">{message || `${missing.length} ${missing.length === 1 ? 'Ortsangabe benötigt' : 'Ortsangaben benötigen'} noch Koordinaten.`}</p>
    {error && <p role="alert">{error} <button type="button" className="control-button" disabled={choosing} onClick={() => { attempted.current.clear(); setRetry(value => value + 1); }}>Erneut versuchen</button></p>}
    {!!choices.length && <details>
      <summary>{choices.length} {choices.length === 1 ? 'Ort' : 'Orte'} prüfen</summary>
      {choices.map(([place, results]) => <div key={place} className="research-geocoding-choice">
        <strong>{place}</strong>
        {editingPlace === place ? <ResearchPlaceResolution place={place} disabled={choosing} onResolve={result => void choose(place, result)} onCancel={cancelEditing} /> : <>
          {results.length ? <>
            <p>{results.length === 1 ? 'Alternativer Treffer – bitte Zuordnung prüfen.' : 'Mehrere Treffer – bitte Zuordnung prüfen.'}</p>
            <ul>{rankVitalPlaceResults(place, results).map(result => <li key={result.id}>
              <button type="button" className="control-button research-geocoding-result" data-recommended={result.recommended || undefined} disabled={choosing || Boolean(message) || Boolean(editingPlace)} onClick={() => void choose(place, result)}>
                {result.recommended && <span className="research-geocoding-badge">Wahrscheinlichster Treffer</span>}
                <span>{result.label}</span>{result.recommended && <small>{result.reason}</small>}
              </button>
            </li>)}</ul>
          </> : <p>Keine eindeutige Position</p>}
          <button type="button" className="control-button research-geocoding-edit" aria-label={`Position bearbeiten: ${place}`} disabled={choosing} onClick={event => {
            editorHost.current = event.currentTarget.closest<HTMLDivElement>('.research-geocoding-choice');
            setError(''); setMessage(''); setEditingPlace(place);
          }}><Pencil size={14} aria-hidden="true" />Bearbeiten</button>
        </>}
        <ResearchPlaceReferences data={data} place={place} onPersonSelect={onPersonSelect} />
      </div>)}
    </details>}
    <small>Ortsnamen werden über Nominatim gesucht. Vorhandene Koordinaten bleiben erhalten. <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">© OpenStreetMap-Mitwirkende</a></small>
  </section>;
}
