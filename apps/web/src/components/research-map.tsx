import { useCallback, useEffect, useId, useMemo, useRef, useState, type FormEvent } from 'react';
import type * as Leaflet from 'leaflet';
import type { ResearchData } from '@gedflow/api/domain/research';
import { getPersonLifeStatus } from '@gedflow/api/domain/person-life-status';
import { Expand, MapPinOff, MapPinned, Minimize, Moon, Search, Settings2, SlidersHorizontal, Sun, X } from 'lucide-react';
import type { Data } from '../types/data';
import { getDisplayName } from '../utils/chart-data';
import { getPersonEventDraft } from '../utils/person-draft';
import { collectResearchPlaces, type ResearchPlace } from '../utils/research-geography';
import { buildMapJourneys, filterMapPlaces, groupMapLocations, journeyHighlightStyle, MAP_CONSENT_KEY, type ResearchMapFilters } from '../utils/research-map-controls';
import { MAP_THEME_KEY, readMapConsentCookie, saveMapConsentCookie, readMapTheme, saveMapTheme } from '../utils/research-map-preferences';
import { searchMapLocations, type MapSearchResult } from '../utils/research-place-search';
import { formatGenealogyDate } from '../utils/date-format';
import './research-geography.css';
import './research-map-design.css';
import { SearchableSelect } from './searchable-select';
import { ResearchGeocoding, type ResolveVitalPlace } from './research-geocoding';
import { createResearchPopupIcon } from './research-popup-icons';

export type ResearchViewProps = { data: Data; research: ResearchData; onPersonSelect?: (id: string) => void; onPlaceCoordinates?: ResolveVitalPlace };
const COLORS = ['#b7d48e', '#81b8df', '#d2a3c6', '#e3b783', '#88cac0', '#b5abdf'];
const KINDS: Array<{ value: ResearchPlace['kind']; label: string }> = [
  { value: 'residence', label: 'Wohnorte' }, { value: 'birth', label: 'Geburtsorte' },
  { value: 'death', label: 'Sterbeorte' }, { value: 'event', label: 'Weitere Ereignisse' }, { value: 'image', label: 'Bilder' },
];
const STATUS = { living: 'Lebend', deceased: 'Verstorben', unknown: 'Unbekannt' };
const PLACE_LABELS = { birth: 'Geburt', death: 'Tod', residence: 'Wohnort', event: 'Ereignis', image: 'Foto' };

function MapConsentPrompt({ onChoose, onClose }: { onChoose: (choice: 'allowed' | 'denied') => void; onClose: () => void }) {
  const headingId = useId();
  const descriptionId = useId();
  const promptRef = useRef<HTMLElement>(null);
  useEffect(() => {
    const previousFocus = document.activeElement as HTMLElement | null;
    promptRef.current?.querySelector<HTMLButtonElement>('button')?.focus({ preventScroll: true });
    return () => previousFocus?.focus({ preventScroll: true });
  }, []);
  return <div className="research-map-consent-overlay"><section className="research-map-consent" ref={promptRef} role="dialog" aria-labelledby={headingId} aria-describedby={descriptionId} onKeyDown={event => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); onClose(); } }}>
    <MapPinned size={32} aria-hidden="true" />
    <h3 id={headingId}>Karte laden?</h3>
    <p id={descriptionId}>Entdecke die Lebenswege deiner Familie mit OpenStreetMap. Dabei werden Kartenkacheln geladen. Fehlende Koordinaten von Geburts- und Sterbeorten werden automatisch über Nominatim gesucht. Übermittelt werden nur Ortsnamen, keine Personennamen oder Lebensdaten.</p>
    <div className="research-consent-actions"><button type="button" className="control-button research-primary" onClick={() => onChoose('allowed')}>Karte anzeigen</button><button type="button" className="control-button" onClick={() => onChoose('denied')}>Ohne Karte fortfahren</button></div>
    <small>Deine Entscheidung wird für ein Jahr als Cookie gespeichert. Über das Zahnrad kannst du sie jederzeit ändern.</small>
  </section></div>;
}

/** Imported names and places remain text nodes, never popup HTML. */
function placePopup(points: ResearchPlace[], people: Map<string, Data[number]>, onPersonSelect?: (id: string) => void,
  onHighlightPerson?: (id: string) => void, highlightablePeople?: ReadonlySet<string>) {
  const popup = document.createElement('div'); popup.className = 'research-pin-popup';
  popup.tabIndex = -1; popup.setAttribute('role', 'group'); popup.setAttribute('aria-label', `Personen am Ort ${points[0]!.place}`);
  const heading = document.createElement('strong'); heading.textContent = points[0]!.place; popup.append(heading);
  const body = document.createElement('div'); body.className = 'research-popup-people'; body.tabIndex = 0;
  body.setAttribute('role', 'region'); body.setAttribute('aria-label', 'Personen und Ereignisse an diesem Ort');
  popup.append(body);
  const peopleIds = new Set(points.flatMap(point => point.personIds));
  for (const point of points.filter(point => !point.personIds.length)) {
    const detail = document.createElement('p'); detail.textContent = `${point.title}${point.date ? ` · ${formatGenealogyDate(point.date)}` : ''}`; body.append(detail);
  }
  for (const id of peopleIds) {
    const person = people.get(id); if (!person) continue;
    const section = document.createElement('section');
    const personHeading = document.createElement('header'); personHeading.className = 'research-popup-person-heading';
    const name = document.createElement('strong'); name.textContent = getDisplayName(person); personHeading.append(name);
    const lifeStatus = getPersonLifeStatus(person);
    const status = document.createElement('span'); status.dataset.status = lifeStatus; status.textContent = STATUS[lifeStatus]; personHeading.append(status);
    section.append(personHeading);
    const localEvents = points.filter(point => point.personIds.includes(id) && point.kind !== 'birth' && point.kind !== 'death');
    if (localEvents.length) {
      const events = document.createElement('ul'); events.className = 'research-popup-events';
      for (const point of localEvents) {
        const event = document.createElement('li');
        const label = document.createElement('span'); label.textContent = point.kind === 'event' ? point.title : PLACE_LABELS[point.kind];
        const date = document.createElement('strong'); date.textContent = point.date ? formatGenealogyDate(point.date) : 'Datum unbekannt';
        event.append(label, date);
        if (point.kind === 'image') { const title = document.createElement('span'); title.className = 'research-popup-event-title'; title.textContent = point.title; event.append(title); }
        events.append(event);
      }
      section.append(events);
    }
    const vitals = document.createElement('dl'); vitals.className = 'research-popup-vitals';
    for (const [type, label] of [['BIRT', 'Geboren'], ['DEAT', 'Gestorben']] as const) {
      const event = getPersonEventDraft(person, type);
      const eventAtLocation = points.some(point => point.personIds.includes(id) && point.kind === (type === 'BIRT' ? 'birth' : 'death'));
      if (!event.date && !event.place && !eventAtLocation) continue;
      const row = document.createElement('div');
      const term = document.createElement('dt'); term.title = label; term.dataset.eventType = type;
      const termLabel = document.createElement('span'); termLabel.className = 'research-visually-hidden'; termLabel.textContent = label;
      term.append(createResearchPopupIcon(type === 'BIRT' ? 'birth' : 'death'), termLabel);
      const detail = document.createElement('dd');
      const date = document.createElement('strong'); date.textContent = event.date ? formatGenealogyDate(event.date) : 'Datum unbekannt'; detail.append(date);
      if (event.place || eventAtLocation) {
        const place = document.createElement('span');
        const atLocation = (!event.place && eventAtLocation) || event.place.trim() === points[0]!.place.trim();
        place.className = atLocation ? 'research-popup-at-location' : 'research-popup-vital-place';
        place.textContent = atLocation ? 'An diesem Ort' : event.place;
        detail.append(place);
      }
      row.append(term, detail); vitals.append(row);
    }
    if (vitals.childElementCount) section.append(vitals);
    const actions = document.createElement('div'); actions.className = 'research-popup-person-actions';
    actions.setAttribute('role', 'group'); actions.setAttribute('aria-label', `Aktionen für ${getDisplayName(person)}`);
    if (onHighlightPerson && highlightablePeople?.has(id)) {
      const button = document.createElement('button'); button.type = 'button'; button.className = 'research-popup-highlight-button';
      button.title = 'Verbindungen hervorheben'; button.append(createResearchPopupIcon('highlight')); button.dataset.highlightPerson = id;
      button.setAttribute('aria-label', `Verbindungen von ${getDisplayName(person)} hervorheben`); button.setAttribute('aria-pressed', 'false');
      button.addEventListener('click', () => onHighlightPerson(id)); actions.append(button);
    }
    if (onPersonSelect) {
      const button = document.createElement('button'); button.type = 'button'; button.title = 'Im Stammbaum öffnen'; button.append(createResearchPopupIcon('tree'));
      button.setAttribute('aria-label', `${getDisplayName(person)} im Stammbaum anzeigen`);
      button.addEventListener('click', () => onPersonSelect(id)); actions.append(button);
    }
    if (actions.childElementCount) section.append(actions);
    body.append(section);
  }
  return popup;
}

export function ResearchMap({ data, research, onPersonSelect, onPlaceCoordinates, points: suppliedPoints, showPlaceList = false, onFullscreenContainerChange }: ResearchViewProps & { points?: ResearchPlace[]; showPlaceList?: boolean; onFullscreenContainerChange?: (container: HTMLDivElement | null) => void }) {
  const [consent, setConsent] = useState(readMapConsentCookie);
  const [consentOpen, setConsentOpen] = useState(() => readMapConsentCookie() === 'unset');
  const [mapTheme, setMapTheme] = useState(readMapTheme);
  const mapEnabled = consent === 'allowed';
  const [filters, setFilters] = useState<ResearchMapFilters>({ query: '', personId: '', lifeStatus: 'all', kinds: KINDS.map(kind => kind.value) });
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [mapError, setMapError] = useState('');
  const [zoomHint, setZoomHint] = useState(false);
  const [mapReady, setMapReady] = useState(false);
  const [placeQuery, setPlaceQuery] = useState('');
  const [searchResults, setSearchResults] = useState<MapSearchResult[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchMessage, setSearchMessage] = useState('');
  const [highlightedPersonId, setHighlightedPersonId] = useState('');
  const [hoveredPersonId, setHoveredPersonId] = useState('');
  const [focusedPersonId, setFocusedPersonId] = useState('');
  const highlightedPersonRef = useRef('');
  const hoveredPinPeopleRef = useRef<readonly string[]>([]);
  const focusedPinPeopleRef = useRef<readonly string[]>([]);
  const applyHighlightRef = useRef<() => void>(() => {});
  const togglePersonHighlight = useCallback((id: string) => setHighlightedPersonId(previous => previous === id ? '' : id), []);
  const containerRef = useRef<HTMLDivElement>(null);
  const frameRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<Leaflet.Map | null>(null);
  const leafletRef = useRef<typeof Leaflet | null>(null);
  const selectedSearchRef = useRef<Leaflet.Marker | null>(null);
  const searchAbortRef = useRef<AbortController | null>(null);
  const pointsRef = useRef<Leaflet.LatLngTuple[]>([]);
  const people = useMemo(() => new Map(data.map(person => [person.id, person])), [data]);
  const points = useMemo(() => suppliedPoints || collectResearchPlaces(data, research), [data, research, suppliedPoints]);
  const visible = useMemo(() => filterMapPlaces(points, data, filters), [points, data, filters]);
  const mapLocations = useMemo(() => groupMapLocations(visible), [visible]);
  const journeys = useMemo(() => buildMapJourneys(visible), [visible]);
  const highlightablePeople = useMemo(() => new Set(journeys.map(journey => journey.personId)), [journeys]);
  const highlightedPerson = people.get(highlightedPersonId);
  const previewPersonId = hoveredPersonId || focusedPersonId;
  const effectivePersonId = people.has(previewPersonId) ? previewPersonId : highlightedPerson ? highlightedPersonId : '';
  highlightedPersonRef.current = effectivePersonId;
  const mappedCount = mapLocations.length;
  const unmappedCount = visible.filter(point => !point.coordinates).length;
  const activeFilters = (filters.lifeStatus !== 'all' ? 1 : 0) + (filters.personId ? 1 : 0) + (filters.kinds.length !== KINDS.length ? 1 : 0);

  useEffect(() => { setHoveredPersonId(''); setFocusedPersonId(''); }, [visible]);

  function chooseMap(choice: 'allowed' | 'denied') { saveMapConsentCookie(choice); setConsent(choice); setConsentOpen(false); }
  function toggleMapTheme() { const next = mapTheme === 'light' ? 'dark' : 'light'; saveMapTheme(next); setMapTheme(next); }
  function resetFilters() { setFilters({ query: '', personId: '', lifeStatus: 'all', kinds: KINDS.map(kind => kind.value) }); }
  useEffect(() => {
    const changed = (event: StorageEvent) => {
      if (event.key === MAP_CONSENT_KEY || event.key === null) setConsent(readMapConsentCookie());
      if (event.key === MAP_THEME_KEY || event.key === null) setMapTheme(readMapTheme());
    };
    window.addEventListener('storage', changed);
    return () => window.removeEventListener('storage', changed);
  }, []);
  useEffect(() => {
    if (!expanded) return;
    const previousFocus = document.activeElement as HTMLElement | null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const frame = frameRef.current;
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.preventDefault(); setExpanded(false); }
      if (event.key !== 'Tab' || !frame) return;
      const controls = [...frame.querySelectorAll<HTMLElement>('button:not([disabled]), input:not([disabled]), a[href], [tabindex="0"]')].filter(element => element.getClientRects().length);
      if (!controls.length) return;
      const first = controls[0]!, last = controls.at(-1)!;
      if (event.shiftKey && (document.activeElement === first || !frame.contains(document.activeElement))) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && (document.activeElement === last || !frame.contains(document.activeElement))) { event.preventDefault(); first.focus(); }
    };
    document.addEventListener('keydown', handleKey);
    frame?.querySelector<HTMLElement>('.research-fullscreen-button')?.focus();
    return () => { document.body.style.overflow = previousOverflow; document.removeEventListener('keydown', handleKey); previousFocus?.focus({ preventScroll: true }); };
  }, [expanded]);
  useEffect(() => {
    let wasFullscreen = false;
    const changed = () => {
      const active = document.fullscreenElement === frameRef.current;
      if (wasFullscreen && !active) frameRef.current?.querySelector<HTMLElement>('.research-fullscreen-button')?.focus({ preventScroll: true });
      wasFullscreen = active;
      setFullscreen(active);
    };
    document.addEventListener('fullscreenchange', changed);
    return () => document.removeEventListener('fullscreenchange', changed);
  }, []);
  useEffect(() => {
    onFullscreenContainerChange?.(fullscreen || expanded ? frameRef.current : null);
    return () => onFullscreenContainerChange?.(null);
  }, [fullscreen, expanded, onFullscreenContainerChange]);
  useEffect(() => () => searchAbortRef.current?.abort(), []);

  useEffect(() => {
    if (!mapEnabled || !containerRef.current) return;
    const container = containerRef.current;
    let active = true;
    let map: Leaflet.Map | undefined;
    let observer: ResizeObserver | undefined;
    let hintTimer: ReturnType<typeof setTimeout> | undefined;
    const wheel = (event: WheelEvent) => {
      if (event.ctrlKey || event.metaKey) {
        event.preventDefault();
        if (event.deltaY && map) map.setZoomAround(map.mouseEventToContainerPoint(event), map.getZoom() + (event.deltaY < 0 ? 1 : -1), { animate: false });
        setZoomHint(false);
      } else {
        setZoomHint(true); clearTimeout(hintTimer); hintTimer = setTimeout(() => setZoomHint(false), 1600);
      }
    };
    setMapError('');
    void import('leaflet').then(L => {
      if (!active) return;
      leafletRef.current = L;
      map = L.map(container, { scrollWheelZoom: false }).setView([51.1657, 10.4515], 4);
      mapRef.current = map;
      L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© OpenStreetMap contributors' }).addTo(map);
      container.addEventListener('wheel', wheel, { passive: false });
      observer = new ResizeObserver(() => {
        map?.invalidateSize();
        if (pointsRef.current.length) map?.fitBounds(L.latLngBounds(pointsRef.current), { padding: [40, 40], maxZoom: 12, animate: false });
      }); observer.observe(container);
      setMapReady(true);
    }).catch(() => { if (active) setMapError('Die Karte konnte nicht geladen werden. Versuche es erneut.'); });
    return () => { active = false; clearTimeout(hintTimer); container.removeEventListener('wheel', wheel);
      observer?.disconnect(); map?.remove(); mapRef.current = null; selectedSearchRef.current = null; setMapReady(false);
      searchAbortRef.current?.abort(); setSearching(false); setSearchResults([]); setSearchMessage(''); };
  }, [mapEnabled]);

  useEffect(() => {
    const map = mapRef.current, L = leafletRef.current;
    if (!mapReady || !map || !L) return;
    hoveredPinPeopleRef.current = []; focusedPinPeopleRef.current = [];
    const layers = L.layerGroup().addTo(map), arrows = L.layerGroup().addTo(map);
    const journeyLayers: Array<{ personId: string; line: Leaflet.Polyline; halo: Leaflet.Polyline }> = [];
    const markers: Array<{ personIds: string[]; marker: Leaflet.Marker }> = [];
    const highlightButtons: HTMLButtonElement[] = [];
    let arrowMarkers: Array<{ personId: string; marker: Leaflet.Marker }> = [];
    const positions: Leaflet.LatLngTuple[] = [];
    const colors = new Map(data.map((person, index) => [person.id, COLORS[index % COLORS.length]!]));
    for (const location of mapLocations) {
      const point = location.points[0]!;
      positions.push(location.coordinates);
      const color = point.kind === 'image' ? '#e3b783' : colors.get(point.personIds[0] || '') || COLORS[0]!;
      const icon = L.divIcon({ className: 'research-location-pin', iconSize: [44, 44], iconAnchor: [22, 39], popupAnchor: [0, -30],
        html: `<svg viewBox="0 0 28 36" aria-hidden="true"><path d="M14 35S2 22 2 14a12 12 0 1 1 24 0c0 8-12 21-12 21Z" fill="${color}" stroke="#203428" stroke-width="2"/><circle cx="14" cy="14" r="4" fill="#203428"/></svg>${location.points.length > 1 ? `<span class="research-pin-count">${location.points.length}</span>` : ''}` });
      const ids = [...new Set(location.points.flatMap(point => point.personIds))];
      const names = ids.map(id => people.get(id)).filter(Boolean).map(person => getDisplayName(person!));
      const marker = L.marker(location.coordinates, { icon, title: `${point.place}${names.length ? ` · ${names.join(', ')}` : ''}`, alt: `Ort: ${point.place}`, riseOnHover: true }).addTo(layers);
      markers.push({ personIds: ids, marker });
      const element = marker.getElement();
      element?.setAttribute('aria-label', `Ort: ${point.place}${names.length ? ` · ${names.join(', ')}` : ''}`);
      element?.setAttribute('aria-expanded', 'false');
      marker.on('mouseover', () => { hoveredPinPeopleRef.current = ids; applyHighlightRef.current(); });
      marker.on('mouseout', () => { hoveredPinPeopleRef.current = []; applyHighlightRef.current(); });
      element?.addEventListener('focus', () => { focusedPinPeopleRef.current = ids; applyHighlightRef.current(); });
      element?.addEventListener('blur', () => { focusedPinPeopleRef.current = []; applyHighlightRef.current(); });
      const popup = placePopup(location.points, people, onPersonSelect, togglePersonHighlight, highlightablePeople);
      highlightButtons.push(...popup.querySelectorAll<HTMLButtonElement>('[data-highlight-person]'));
      marker.bindPopup(popup, { className: 'research-map-popup', minWidth: 310, maxWidth: 310, autoPanPaddingTopLeft: L.point(10, 76) });
      marker.on('popupopen', () => { element?.setAttribute('aria-expanded', 'true'); popup.focus({ preventScroll: true }); });
      marker.on('popupclose', () => { element?.setAttribute('aria-expanded', 'false'); element?.focus({ preventScroll: true }); });
      popup.addEventListener('keydown', event => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); marker.closePopup(); element?.focus({ preventScroll: true }); } });
    }
    for (const journey of journeys) {
      const coordinates = journey.points.map(point => point.coordinates!);
      const color = colors.get(journey.personId) || COLORS[0]!;
      const options = { dashArray: journey.chronological ? undefined : '8 6', interactive: false };
      const halo = L.polyline(coordinates, { ...options, color: '#203428', weight: 6, opacity: .9 }).addTo(layers);
      const line = L.polyline(coordinates, { ...options, color, weight: 2, opacity: 1, className: 'research-journey-line' }).addTo(layers);
      line.getElement()?.setAttribute('data-person-id', journey.personId);
      journeyLayers.push({ personId: journey.personId, line, halo });
    }
    const applyHighlight = () => {
      const selectedId = highlightedPersonRef.current;
      const pinPeople = hoveredPinPeopleRef.current.length ? hoveredPinPeopleRef.current : focusedPinPeopleRef.current;
      const soft = pinPeople.length > 0;
      const selectedPeople = soft ? pinPeople : selectedId ? [selectedId] : [];
      const styleFor = (id: string) => journeyHighlightStyle(id, selectedPeople, soft ? 'soft' : 'strong');
      for (const { personId, line, halo } of journeyLayers) {
        const style = styleFor(personId);
        line.setStyle({ weight: style.weight, opacity: style.opacity });
        halo.setStyle({ weight: style.weight + 4, opacity: style.haloOpacity });
      }
      for (const { personId, halo, line } of journeyLayers) if (selectedPeople.includes(personId)) { halo.bringToFront(); line.bringToFront(); }
      for (const { personIds, marker } of markers) {
        const selected = personIds.some(id => selectedPeople.includes(id));
        marker.setOpacity(!selectedPeople.length || selected ? 1 : soft ? .55 : .35); marker.setZIndexOffset(selected ? 1000 : 0);
      }
      for (const { personId, marker } of arrowMarkers) marker.setOpacity(styleFor(personId).opacity);
      for (const button of highlightButtons) {
        const selected = button.dataset.highlightPerson === selectedId;
        button.setAttribute('aria-pressed', String(selected)); button.title = selected ? 'Hervorhebung aufheben' : 'Verbindungen hervorheben';
      }
    };
    applyHighlightRef.current = applyHighlight;
    const drawArrows = () => {
      arrows.clearLayers();
      arrowMarkers = [];
      for (const journey of journeys) {
        const color = colors.get(journey.personId) || COLORS[0]!;
        for (let index = 1; index < journey.points.length; index++) {
          const start = map.latLngToLayerPoint(journey.points[index - 1]!.coordinates!);
          const end = map.latLngToLayerPoint(journey.points[index]!.coordinates!);
          const dx = end.x - start.x, dy = end.y - start.y, length = Math.hypot(dx, dy);
          if (length < 20) continue;
          const count = Math.min(5, Math.max(1, Math.floor(length / 100))), angle = Math.atan2(dy, dx) * 180 / Math.PI;
          for (let arrow = 1; arrow <= count; arrow++) {
            const fraction = arrow / (count + 1), position = map.layerPointToLatLng(L.point(start.x + dx * fraction, start.y + dy * fraction));
            const marker = L.marker(position, { interactive: false, keyboard: false, icon: L.divIcon({ className: 'research-path-arrow', iconSize: [18, 18], iconAnchor: [9, 9],
              html: `<svg viewBox="0 0 18 18" style="transform:rotate(${angle}deg)" aria-hidden="true"><path d="m5 3 6 6-6 6" fill="none" stroke="#203428" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/><path d="m5 3 6 6-6 6" fill="none" stroke="${color}" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/></svg>` }) }).addTo(arrows);
            arrowMarkers.push({ personId: journey.personId, marker });
          }
        }
      }
      applyHighlight();
    };
    pointsRef.current = positions;
    if (positions.length) map.fitBounds(L.latLngBounds(positions), { padding: [40, 40], maxZoom: 12, animate: false });
    drawArrows(); map.on('zoomend viewreset', drawArrows);
    return () => { if (applyHighlightRef.current === applyHighlight) applyHighlightRef.current = () => {}; map.off('zoomend viewreset', drawArrows); layers.remove(); arrows.remove(); };
  }, [mapReady, visible, mapLocations, data, people, onPersonSelect, journeys, highlightablePeople, togglePersonHighlight]);

  useEffect(() => {
    if (highlightedPersonId && !people.has(highlightedPersonId)) setHighlightedPersonId('');
    applyHighlightRef.current();
  }, [highlightedPersonId, effectivePersonId, people]);

  async function toggleFullscreen() {
    if (expanded) { setExpanded(false); return; }
    setMapError('');
    try { if (document.fullscreenElement === frameRef.current) await document.exitFullscreen();
      else if (frameRef.current?.requestFullscreen) await frameRef.current.requestFullscreen();
      else throw new Error('Vollbild wird von diesem Browser nicht unterstützt.');
    } catch { setExpanded(true); }
  }
  async function findPlace(event: FormEvent) {
    event.preventDefault(); if (!mapEnabled || searching) return;
    searchAbortRef.current?.abort();
    const controller = new AbortController(); searchAbortRef.current = controller;
    setSearching(true); setSearchMessage(''); setSearchResults([]);
    try { const results = await searchMapLocations(placeQuery, controller.signal);
      if (controller.signal.aborted) return;
      setSearchResults(results); if (!results.length) setSearchMessage('Kein Ort gefunden.');
    } catch (cause) { if (!controller.signal.aborted) setSearchMessage(cause instanceof Error ? cause.message : 'Ortssuche fehlgeschlagen.'); }
    finally { if (!controller.signal.aborted) setSearching(false); }
  }
  function focusSearch(result: MapSearchResult) {
    const map = mapRef.current, L = leafletRef.current; if (!map || !L) return;
    selectedSearchRef.current?.remove();
    const text = document.createElement('span'); text.textContent = result.label;
    selectedSearchRef.current = L.marker([result.lat, result.lon], { title: result.label, icon: L.divIcon({ className: 'research-search-pin', html: '<span aria-hidden="true">⌖</span>', iconSize: [30, 30], iconAnchor: [15, 15] }) }).addTo(map).bindPopup(text);
    map.setView([result.lat, result.lon], 12, { animate: false }); selectedSearchRef.current.openPopup(); setSearchResults([]);
  }

  return <section className="research-geography" aria-label="Orte">
    {!showPlaceList && <header className="research-section-heading"><div><h2>Orte und Lebenswege</h2><p>Entdecke, wo deine Familie gelebt hat und wohin ihr Weg führte.</p></div></header>}
    <div className="research-geography-toolbar">
      <label className="research-local-search"><span className="research-visually-hidden">Gespeicherte Orte durchsuchen</span><Search size={18} aria-hidden="true" /><input type="search" value={filters.query} placeholder="Ort oder Region suchen" onChange={event => setFilters({ ...filters, query: event.target.value })} /></label>

    </div>
    {onPlaceCoordinates && <ResearchGeocoding data={data} enabled={mapEnabled} onResolve={onPlaceCoordinates} onPersonSelect={onPersonSelect} />}
    {mapEnabled && highlightedPerson && <div className="research-highlight-status">
      <span role="status">Verbindungen von <strong>{getDisplayName(highlightedPerson)}</strong> hervorgehoben.{!highlightablePeople.has(highlightedPersonId) && ' In dieser Ansicht sind keine Verbindungslinien dieser Person sichtbar.'}</span>
    </div>}
    <div className="research-map-summary" role="status"><span><strong>{mappedCount}</strong> {mappedCount === 1 ? 'Ort auf der Karte' : 'Orte auf der Karte'}{unmappedCount > 0 && ` · ${unmappedCount} Angaben ohne Koordinaten`}</span><span>Pins öffnen die zugehörigen Personen</span></div>
    <div className={showPlaceList ? 'research-geography-layout' : undefined}>
      <div className={`research-map-frame${expanded ? ' research-map-expanded' : ''}`} data-map-theme={mapTheme} data-select-popup-root="" ref={frameRef} role={expanded ? 'dialog' : undefined} aria-modal={expanded || undefined} aria-label={expanded ? 'Karte im Vollbild' : undefined}>
        <div className="research-map-actions">
          <button type="button" className="research-map-icon-button" aria-label={activeFilters ? `Filter (${activeFilters} aktiv)` : 'Filter'} title="Filter" aria-expanded={filtersOpen} aria-controls="research-map-filters" onClick={() => setFiltersOpen(value => !value)}><SlidersHorizontal size={18} aria-hidden="true" />{activeFilters > 0 && <span className="research-map-filter-count">{activeFilters}</span>}</button>
          {mapEnabled && effectivePersonId && <button type="button" className="research-map-icon-button research-highlight-clear" aria-label="Hervorhebung aufheben" title="Hervorhebung aufheben" onClick={() => { setHighlightedPersonId(''); setHoveredPersonId(''); setFocusedPersonId(''); }}><X size={18} aria-hidden="true" /></button>}
          {mapEnabled && <form className="research-map-search" onSubmit={event => void findPlace(event)}><label><span className="research-visually-hidden">Ort auf der Karte suchen</span><input type="search" value={placeQuery} maxLength={200} placeholder="Ort auf Karte suchen" onChange={event => setPlaceQuery(event.target.value)} /></label><button type="submit" disabled={searching || placeQuery.trim().length < 2} aria-label="Ort suchen" title="Ortsnamen bei OpenStreetMap suchen"><Search size={18} aria-hidden="true" /></button></form>}
          {mapEnabled && <button type="button" className="research-map-icon-button" aria-label="Dunkle Karte" aria-pressed={mapTheme === 'dark'} title={mapTheme === 'dark' ? 'Helle Karte einschalten' : 'Dunkle Karte einschalten'} onClick={toggleMapTheme}>{mapTheme === 'dark' ? <Sun size={18} aria-hidden="true" /> : <Moon size={18} aria-hidden="true" />}</button>}
          <button type="button" className="research-map-icon-button" aria-label="Karteneinstellungen" title="Karteneinstellungen" aria-expanded={consentOpen} onClick={() => setConsentOpen(value => !value)}><Settings2 size={18} aria-hidden="true" /></button>
          <button type="button" className="research-fullscreen-button" aria-label={fullscreen || expanded ? 'Vollbild verlassen' : 'Karte im Vollbild öffnen'} title={fullscreen || expanded ? 'Vollbild verlassen' : 'Vollbild'} onClick={() => void toggleFullscreen()}>{fullscreen || expanded ? <Minimize size={18} aria-hidden="true" /> : <Expand size={18} aria-hidden="true" />}</button>
        </div>
    <div id="research-map-filters" className="research-map-filters" hidden={!filtersOpen}>
      <label>Lebensstatus<SearchableSelect aria-label="Lebensstatus" searchable={false} value={filters.lifeStatus} onChange={event => setFilters({ ...filters, lifeStatus: event.target.value as ResearchMapFilters['lifeStatus'] })}><option value="all">Alle Lebensstatus</option><option value="living">Nur Lebende</option><option value="deceased">Nur Verstorbene</option><option value="unknown">Unbekannter Status</option></SearchableSelect></label>
      <label>Person<SearchableSelect aria-label="Person" value={filters.personId} onChange={event => setFilters({ ...filters, personId: event.target.value })}><option value="">Alle Personen</option>{data.map(person => <option key={person.id} value={person.id}>{getDisplayName(person)}</option>)}</SearchableSelect></label>
      <fieldset><legend>Ortsarten</legend>{KINDS.map(kind => <label key={kind.value}><input type="checkbox" checked={filters.kinds.includes(kind.value)} onChange={event => setFilters({ ...filters, kinds: event.target.checked ? [...filters.kinds, kind.value] : filters.kinds.filter(value => value !== kind.value) })} />{kind.label}</label>)}</fieldset>
      <button type="button" className="research-reset-filters" onClick={resetFilters}>Filter zurücksetzen</button>
    </div>
        {mapEnabled && (searchResults.length > 0 || searchMessage || searching) && <div className="research-map-search-results" aria-live="polite">{searching && <p>Ort wird gesucht…</p>}{searchMessage && <p>{searchMessage}</p>}{searchResults.map(result => <button type="button" key={result.id} onClick={() => focusSearch(result)}>{result.label}</button>)}<button type="button" className="research-search-close" onClick={() => { searchAbortRef.current?.abort(); setSearching(false); setSearchResults([]); setSearchMessage(''); }} aria-label="Suchergebnisse schließen"><X size={15} aria-hidden="true" /></button></div>}
        {mapEnabled ? <><div className="research-map-canvas" ref={containerRef} aria-label="Karte der Familienorte" />{zoomHint && <div className="research-map-zoom-hint" role="status">Zum Zoomen Strg gedrückt halten und scrollen</div>}
          <div className="research-map-legend"><span>Strg + Scroll zum Zoomen</span><span>Gestrichelt: Reihenfolge teilweise unbekannt</span></div>
          {mappedCount === 0 && <div className="research-map-empty" role="status"><MapPinOff size={28} aria-hidden="true" /><h3>Hier fehlen noch die Pins</h3><p>{visible.length ? 'Für diese Angaben sind noch keine Koordinaten hinterlegt. Ergänze sie beim Wohnort oder Ereignis der Person.' : 'Für diese Auswahl sind keine Orte vorhanden. Versuche andere Filter oder ergänze einen Wohnort.'}</p>{(activeFilters > 0 || filters.query) && <button type="button" className="control-button" onClick={resetFilters}>Filter zurücksetzen</button>}</div>}</> : <div className="research-map-disabled"><MapPinned size={34} aria-hidden="true" /><h3>Karte deaktiviert</h3><p>Deine Ortsangaben bleiben im Zeitverlauf verfügbar.</p><button type="button" className="control-button" onClick={() => setConsentOpen(true)}>Karteneinstellungen öffnen</button></div>}
        {consentOpen && <MapConsentPrompt onChoose={chooseMap} onClose={() => setConsentOpen(false)} />}
        {mapError && <p className="research-map-error" role="alert">{mapError}</p>}
      </div>
      {showPlaceList && <div className="research-place-list"><h3>Orte im Zeitverlauf</h3>
        {!visible.length ? <p>Keine Orte für diese Auswahl.</p> : <ol>{[...visible].reverse().map(point => <li key={point.id} data-kind={point.kind} onMouseEnter={() => setHoveredPersonId(point.personIds[0] || '')} onMouseLeave={() => setHoveredPersonId('')} onFocus={event => setFocusedPersonId((event.target as HTMLElement).dataset.personId || point.personIds[0] || '')} onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setFocusedPersonId(''); }}>
          <div className="research-place-date">{point.date ? formatGenealogyDate(point.date) : 'Datum unbekannt'}</div>
          <strong>{point.place === 'Place not recorded' ? 'Ort nicht erfasst' : point.place}</strong><span>{point.kind === 'image' ? point.title : PLACE_LABELS[point.kind]}{!point.coordinates && ' · Ohne Koordinaten'}</span>
          <div className="research-place-people">{point.personIds.map(id => { const person = people.get(id); if (!person) return null;
            return onPersonSelect ? <button type="button" key={id} data-person-id={id} onMouseEnter={() => setHoveredPersonId(id)} onClick={() => onPersonSelect(id)}>{getDisplayName(person)}</button> : <span key={id} tabIndex={0} data-person-id={id} onMouseEnter={() => setHoveredPersonId(id)}>{getDisplayName(person)}</span>;
          })}</div>
        </li>)}</ol>}
      </div>}
    </div>
  </section>;
}
