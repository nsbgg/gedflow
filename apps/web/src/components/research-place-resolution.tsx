import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { MapSearchResult } from '../utils/research-place-search';
import { searchGenealogyPlace } from '../utils/research-geocoding-search';
import { rankVitalPlaceResults } from '../utils/research-geocoding';
import './research-place-resolution.css';

export function ResearchPlaceResolution({ place, disabled, onResolve, onCancel }: { place: string; disabled: boolean; onResolve: (result: MapSearchResult) => void; onCancel: () => void }) {
  const [query, setQuery] = useState(place.slice(0, 200));
  const [results, setResults] = useState<MapSearchResult[]>([]);
  const [searching, setSearching] = useState(false);
  const [searched, setSearched] = useState(false);
  const [latitude, setLatitude] = useState('');
  const [longitude, setLongitude] = useState('');
  const [error, setError] = useState('');
  const request = useRef<AbortController | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => { inputRef.current?.focus({ preventScroll: true }); return () => request.current?.abort(); }, []);

  async function search(event: FormEvent) {
    event.preventDefault(); if (disabled || searching) return;
    request.current?.abort();
    const controller = new AbortController(); request.current = controller;
    setSearching(true); setError(''); setResults([]); setSearched(false);
    try { const found = await searchGenealogyPlace(query, controller.signal); if (!controller.signal.aborted) { setResults(found.results); setSearched(true); } }
    catch (cause) { if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : 'Die Ortssuche ist fehlgeschlagen.'); }
    finally { if (!controller.signal.aborted) setSearching(false); }
  }
  function saveCoordinates(event: FormEvent) {
    event.preventDefault(); if (disabled) return;
    const lat = Number(latitude), lon = Number(longitude);
    if (!latitude.trim() || !longitude.trim() || !Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) { setError('Gib gültige Koordinaten ein: Breitengrad −90 bis 90, Längengrad −180 bis 180.'); return; }
    setError(''); request.current?.abort(); setSearching(false);
    onResolve({ id: `manual:${lat}:${lon}`, label: place, lat, lon });
  }
  return <fieldset className="research-place-resolution" disabled={disabled}>
    <legend>Position zuordnen</legend>
    <p>Der gespeicherte Ortsname bleibt erhalten. Die Position wird für alle passenden Einträge ohne Koordinaten übernommen.</p>
    <form className="research-manual-place-search" onSubmit={event => void search(event)}>
      <label>Suchbegriff<input ref={inputRef} aria-label="Ort erneut suchen" type="search" required minLength={2} maxLength={200} value={query} onChange={event => { request.current?.abort(); setSearching(false); setResults([]); setSearched(false); setError(''); setQuery(event.target.value); }} /></label>
      <button type="submit" className="control-button" disabled={searching}>{searching ? 'Wird gesucht…' : 'Erneut suchen'}</button>
    </form>
    {searched && !results.length && <p role="status">Keine Treffer. Versuche einen anderen Suchbegriff oder gib die Koordinaten direkt ein.</p>}
    {!!results.length && <ul className="research-manual-place-results">{rankVitalPlaceResults(`${place} | ${query}`, results).map(result => <li key={result.id}><button type="button" className="control-button research-geocoding-result" data-recommended={result.recommended || undefined} onClick={() => onResolve(result)}>
      {result.recommended && <span className="research-geocoding-badge">Wahrscheinlichster Treffer</span>}
      <span>{result.label}</span>{result.recommended && <small>{result.reason}</small>}<small>Position für passende Einträge übernehmen</small>
    </button></li>)}</ul>}
    <details className="research-manual-coordinates"><summary>Koordinaten direkt eingeben</summary><form onSubmit={saveCoordinates}>
      <div><label>Breitengrad<input aria-label="Breitengrad" type="number" required min={-90} max={90} step="any" placeholder="z. B. −27.169" value={latitude} onChange={event => setLatitude(event.target.value)} /></label><label>Längengrad<input aria-label="Längengrad" type="number" required min={-180} max={180} step="any" placeholder="z. B. −53.712" value={longitude} onChange={event => setLongitude(event.target.value)} /></label></div>
      <button type="submit" className="control-button research-primary">Position für alle übernehmen</button>
    </form></details>
    {error && <p className="research-manual-place-error" role="alert">{error}</p>}
    <button type="button" className="research-reset-filters" onClick={onCancel}>Bearbeitung abbrechen</button>
  </fieldset>;
}
