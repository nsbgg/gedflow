import { PasswordInput } from '../components/password-input';
import { searchMapLocations, reverseMapLocation } from '../utils/research-place-search';
import { useEffect, useId, useMemo, useRef, useState, type Dispatch, type SetStateAction, type FormEvent, type MouseEvent } from "react";
import { createPortal, flushSync } from "react-dom";
import { Link, useLocation, useNavigate, useSearch } from "@tanstack/react-router";
import { PasskeySignIn } from '../components/passkey-sign-in';
import * as L from "leaflet";
import type { Chart } from "../core/chart";
import { authClient } from "../auth/client";
import { calculateLayoutRemotely } from "../auth/layout-socket";
import { createLayoutCacheKey, loadCachedLayout, saveCachedLayout, getLayoutCacheDataInput, stableSerializeLayoutInput } from "../auth/layout-cache-api";
import { AccountAvatar } from "../components/account-avatar";
import { useCollaboration } from '../auth/collaboration';
import { CollaborationPresence } from '../components/collaboration-presence';
import { knownTreeRevision } from '../auth/tree-api';
import { GedFlowToast, type ToastKind } from "../components/gedflow-toast";
import { ConfirmDialog } from "../components/confirm-dialog";
import { CreatePersonDialog } from "../components/create-person-dialog";
import { ImportDestinationDialog } from "../components/import-destination-dialog";
import { TreeHistory } from "../components/tree-history";
import { SettingsTabs, PersonEditorTabs, type SettingsTab, type PersonEditorTab } from "../components/settings-tabs";
import { SearchableSelect } from "../components/searchable-select";
import { TreeHistorySummary } from "../components/tree-history-summary";
import { createAccountTree, exportTreeHistoryArchive, getAccountTree, importTreeHistoryArchive, updateAccountTree, type TreeHistoryArchive } from "../auth/tree-api";
import createChart from "../core/chart";
import type { Data, Datum } from "../types/data";
import type { TreeDatum } from "../types/treeData";
import { hydrateLayoutTree, isCompatibleLayoutTree, serializeLayoutTree, type ImportChoiceResponse, type LayoutOptions, type LayoutTreeDto, type LayoutResponse } from "../layout/layout-protocol";
import { layoutPositionsDiffer } from "../layout/layout-difference";
import { getTopologySignature } from "../layout/topology-signature";
import { determineRedrawScope } from "../layout/incremental-redraw";
import { appendGuestHistory, deleteGuestTree, isGuestTreeActive, loadGuestTree, saveGuestTree, touchGuestTree } from "../storage/guest-tree";
import { parseGedcom } from "../utils/gedcom";
import { exceedsImportLayoutLimits, getImportLayoutStats, getInitialMainId } from "../utils/import-layout";
import { getDisplayName, normalizeChartData } from "../utils/chart-data";
import { RelationshipEditor, type RelationshipEditorChange } from '../components/relationship-editor';
import { saveRelationship, removeRelationshipConnection } from '../utils/relationship-editing';
import { RelationshipTypeSettings } from '../components/relationship-type-settings';
import { readRelationshipTypeDefinitions, readGedcomRelationshipTypeDefinitions, mergeRelationshipTypeDefinitions, type RelationshipTypeDefinition } from '../utils/relationship-type-definitions';
import { OpenStatisticsLink, TreeStatistics } from '../components/tree-statistics';
import { emptyResearchData, readResearchData, readGedcomResearchData, mergeResearchData, pruneResearchPeople, type ResearchData } from '@gedflow/api/domain/research';
import { expandHistoryArchive, type HistoryArchive } from '@gedflow/api/domain/history-archive';
import '../styles/research.css';
import { LifeStatusSelector } from '../components/life-status-selector';
import { getChartLifecycleKey } from "../utils/chart-lifecycle";
import { createGedflowJson, parseGedflowHistorySnapshot, parseGedflowJson } from "../utils/gedflow-json";
import { createGedcom } from "../utils/gedcom-export";
import { addManualPerson, type NewPersonConnection } from "../utils/create-person";
import { applyPersonDraft, getAdditionalPersonDetails, getDraftLifeStatus, getPersonLifeStatusDraft, getPersonEventDraft as getPersonEvent, personDraftValidationError, type PersonDraft, type PersonImage, type LocationDraft } from "../utils/person-draft";
import { AdditionalPersonFields } from '../components/additional-person-fields';
import { removePersonFromTree } from "../utils/delete-person";
import { mergeImportedTree } from "../utils/merge-imported-tree";
import { genderValues, genderLabels } from "@gedflow/api/domain/gender";
import loadingAnimationSvg from "../../public/gf_path_fb.svg?raw";

type FamilyTreePageProps = {
  sourceUrl?: string;
};

const DEFAULT_SOURCE_URL = "/Simpsons+Cartoon+Family+Tree.gedflow.json";

function getImportLayoutLimit(name: string, fallback: number) {
  const value = Number(import.meta.env[name]);
  return Number.isFinite(value) && value >= 0 ? value : fallback;
}

const IMPORT_LAYOUT_LIMITS = {
  people: getImportLayoutLimit("VITE_IMPORT_LAYOUT_MAX_PEOPLE", 600),
  partners: getImportLayoutLimit("VITE_IMPORT_LAYOUT_MAX_PARTNERS", 3),
  connections: getImportLayoutLimit("VITE_IMPORT_LAYOUT_MAX_CONNECTIONS", 20),
};

function normalizeImportedHistory(value: unknown, fallbackTitle: string): TreeHistoryArchive {
  if (value && typeof value === 'object' && (value as { version?: unknown }).version === 2) value = expandHistoryArchive(value);
  if (!value || typeof value !== "object" || (value as { version?: unknown }).version !== 1 || !Array.isArray((value as { entries?: unknown }).entries)) {
    throw new Error("The GedFlow version history is invalid.");
  }
  const entries = (value as { entries: unknown[] }).entries.map((value): TreeHistoryArchive["entries"][number] => {
    if (!value || typeof value !== "object") throw new Error("The GedFlow version history contains an invalid revision.");
    const entry = value as Record<string, unknown>;
    const revision = Number(entry.revision);
    if (!Number.isInteger(revision) || revision < 0) throw new Error("The GedFlow version history contains an invalid revision number.");
    const snapshot = (raw: unknown): unknown => {
      if (raw === null) return null;
      let title = fallbackTitle;
      let snapshotData: Data;
      if (Array.isArray(raw)) snapshotData = parseGedflowJson(raw);
      else if (raw && typeof raw === "object" && "document" in raw) {
        const state = raw as { title?: unknown; document: unknown };
        if (typeof state.title === "string" && state.title.trim()) title = state.title;
        snapshotData = parseGedflowJson(state.document);
      } else throw new Error("The GedFlow version history contains an invalid tree snapshot.");
      const source = raw && typeof raw === 'object' && 'document' in raw ? raw.document : raw;
      return { title, document: createGedflowJson(snapshotData, { title, relationshipTypes: readRelationshipTypeDefinitions(source), research: readResearchData(source) }) };
    };
    const createdAt = entry.createdAt instanceof Date ? entry.createdAt.toISOString() : String(entry.createdAt || "");
    if (!Number.isFinite(Date.parse(createdAt))) throw new Error("The GedFlow version history contains an invalid date.");
    const source = entry.source === "mcp" || entry.source === "baseline" || entry.source === "import" ? entry.source : "web";
    const targetRevision = entry.targetRevision === null || entry.targetRevision === undefined ? null : Number(entry.targetRevision);
    return {
      revision, actorName: typeof entry.actorName === "string" ? entry.actorName : "Imported",
      source, operation: typeof entry.operation === "string" ? entry.operation : "imported_change",
      targetRevision, createdAt, before: snapshot(entry.before), after: snapshot(entry.after),
    };
  });
  for (let index = 1; index < entries.length; index++) if (entries[index]!.revision <= entries[index - 1]!.revision) {
    throw new Error("The GedFlow version history has invalid revision ordering.");
  }
  return { version: 1, entries };
}

type Toast = { kind: ToastKind; message: string };
type LayoutMode = "detailed" | "fast";
type ImportLayoutChoice = {
  data: Data;
  mainId: string;
  people: number;
  maxPartners: number;
  maxConnections: number;
  fileName: string;
  reason?: "threshold" | "detailed-failed";
  savedLayout?: LayoutTreeDto;
  savedHistory?: TreeHistoryArchive;
  appendCount?: number;
  relationshipTypes?: RelationshipTypeDefinition[];
  research?: ResearchData;
  documentTitle?: string;
};

function getManualTreeTitle(data: Data, mainId: string) {
  const rootPerson = data.find((person) => person.id === mainId);
  return rootPerson ? `${getDisplayName(rootPerson)}'s family tree` : "Family tree";
}

function getImportedTreeTitle(fileName: string, documentTitle?: string) {
  // Foreign files may carry titles beyond the account's existing name limit.
  // Keep those files importable using the established filename fallback.
  if (documentTitle?.trim() && documentTitle.trim().length <= 160) return documentTitle.trim();
  const title = fileName.replace(/\.(?:gedflow(?:\.json)?|json|ged)$/i, "").replace(/\+/g, " ").replace(/\s+/g, " ").trim();
  return title || "Imported family tree";
}

function getBirthDate(person: Datum) {
  if (person.data.birthday) return String(person.data.birthday);
  const birthEvent = Array.isArray(person.data.events)
    ? person.data.events.find((event: unknown) => Boolean(event && typeof event === "object" && "type" in event && event.type === "BIRT")) as { date?: string } | undefined
    : undefined;
  return birthEvent?.date || "";
}

function getImportErrorMessage(error: unknown) {
  const message = error instanceof Error ? error.message : "";
  if (message.includes("too large")) return message;
  if (message.includes("planarFamily could not solve")) {
    return "This family tree is too complex for the detailed layout. Choose the fast layout and try again.";
  }
  return "We couldn't import that file. Please check the file and try again.";
}

function getBirthDateExample() {
  const date = new Date();
  date.setFullYear(date.getFullYear() - 20);
  return [date.getDate(), date.getMonth() + 1, date.getFullYear()]
    .map((part) => String(part).padStart(2, "0"))
    .join(".");
}

function getPersonImages(person: Datum): PersonImage[] {
  const images = Array.isArray(person.data.images)
    ? person.data.images
      .filter((value: unknown): value is Record<string, unknown> => Boolean(value && typeof value === "object" && typeof (value as Record<string, unknown>).src === "string"))
      .map((image, index) => ({
        id: String(image.id || `image-${person.id}-${index}`),
        src: String(image.src),
        name: String(image.name || `Image ${index + 1}`),
      }))
    : [];
  if (images.length > 0) return images;
  const legacyAvatar = String(person.data.avatar || "");
  return legacyAvatar ? [{ id: `legacy-avatar-${person.id}`, src: legacyAvatar, name: "Profile image" }] : [];
}

function createImageId() {
  return typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `image-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function readImage(file: File) {
  return new Promise<PersonImage>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => typeof reader.result === "string"
      ? resolve({ id: createImageId(), src: reader.result, name: file.name })
      : reject(new Error("Could not read image"));
    reader.onerror = () => reject(reader.error || new Error("Could not read image"));
    reader.readAsDataURL(file);
  });
}

function LegacyLocationPicker({ value, onChange }: { value: LocationDraft; onChange: (value: LocationDraft) => void }) {
  const [query, setQuery] = useState("");
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState("");
  const [mapOpen, setMapOpen] = useState(false);
  const [mapZoom, setMapZoom] = useState(1);
  const [mapOffset, setMapOffset] = useState({ x: 0, y: 0 });
  const dragRef = useRef<{ x: number; y: number; offsetX: number; offsetY: number } | null>(null);
  const draggedRef = useRef(false);
  const zoom = 2;
  const tiles = Array.from({ length: 8 }, (_, index) => ({ x: index % 4, y: Math.floor(index / 4) }));
  const markerPosition = value.latitude !== null && value.longitude !== null
    ? { left: `${((value.longitude + 180) / 360) * 100}%`, top: `${(1 - Math.asinh(Math.tan(value.latitude * Math.PI / 180)) / Math.PI) / 2 * 100}%` }
    : null;

  async function searchAddress() {
    if (!query.trim()) return;
    setSearching(true);
    setSearchError("");
    try {
      const results = await searchMapLocations(query.trim(), new AbortController().signal);
      const result = results[0];
      if (!result) throw new Error("No location found");
      onChange({ latitude: Number(result.lat), longitude: Number(result.lon) });
      setQuery(result.label);
    } catch (error: unknown) {
      setSearchError(error instanceof Error ? error.message : "Address search failed");
    } finally {
      setSearching(false);
    }
  }

  function chooseMapLocation(event: MouseEvent<HTMLDivElement>) {
    const bounds = event.currentTarget.getBoundingClientRect();
    const x = Math.max(0, Math.min(1, ((event.clientX - bounds.left) - mapOffset.x) / mapZoom / bounds.width));
    const y = Math.max(0, Math.min(1, ((event.clientY - bounds.top) - mapOffset.y) / mapZoom / bounds.height));
    const longitude = x * 360 - 180;
    const mercator = Math.PI * (1 - 2 * y);
    const latitude = Math.atan(Math.sinh(mercator)) * 180 / Math.PI;
    onChange({ latitude: Number(latitude.toFixed(6)), longitude: Number(longitude.toFixed(6)) });
  }

  function startMapDrag(event: MouseEvent<HTMLDivElement>) {
    draggedRef.current = false;
    dragRef.current = { x: event.clientX, y: event.clientY, offsetX: mapOffset.x, offsetY: mapOffset.y };
  }

  function moveMap(event: MouseEvent<HTMLDivElement>) {
    if (!dragRef.current) return;
    draggedRef.current = true;
    setMapOffset({ x: dragRef.current.offsetX + event.clientX - dragRef.current.x, y: dragRef.current.offsetY + event.clientY - dragRef.current.y });
  }

  function endMapDrag() {
    dragRef.current = null;
  }

  function changeMapZoom(delta: number) {
    setMapZoom((current) => Math.max(1, Math.min(4, Number((current + delta).toFixed(1)))));
  }

  return <div className="location-picker">
    <div className="location-summary">
      <span>{value.latitude !== null && value.longitude !== null ? `${value.latitude}, ${value.longitude}` : "No map location selected"}</span>
      <button type="button" className="location-open-button" onClick={() => setMapOpen(true)}>Set location</button>
    </div>
    {mapOpen && createPortal(<div className="location-modal-backdrop" role="presentation" onKeyDown={event => { event.stopPropagation(); if (event.key === "Escape") setMapOpen(false); }} onMouseDown={(event) => { if (event.currentTarget === event.target) setMapOpen(false); }}>
      <section className="location-modal" role="dialog" aria-modal="true" aria-label="Choose location">
        <div className="location-modal-heading"><div><strong>Choose location</strong><small>Search an address or click and drag the map</small></div><button type="button" className="location-modal-close" onClick={() => setMapOpen(false)} aria-label="Close location picker">×</button></div>
        <div className="location-search-row">
          <input value={query} onChange={(event) => setQuery(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); void searchAddress(); } }} placeholder="Search an address" aria-label="Search an address" />
          <button type="button" className="location-search-button" onClick={() => void searchAddress()} disabled={searching}>{searching ? "…" : "Search"}</button>
        </div>
        <div className="location-map" onClick={(event) => { if (!draggedRef.current) chooseMapLocation(event); draggedRef.current = false; }} onWheel={(event) => { event.preventDefault(); changeMapZoom(event.deltaY < 0 ? 0.5 : -0.5); }} onMouseDown={startMapDrag} onMouseMove={moveMap} onMouseUp={endMapDrag} onMouseLeave={endMapDrag} role="application" aria-label="Choose location on map">
          <div className="location-map-layer" style={{ transform: `translate(${mapOffset.x}px, ${mapOffset.y}px) scale(${mapZoom})` }}>
            <div className="location-map-grid">{tiles.map((tile) => <img key={`${tile.x}-${tile.y}`} src={`https://tile.openstreetmap.org/${zoom}/${tile.x}/${tile.y}.png`} alt="" />)}</div>
            {markerPosition && <span className="location-map-marker" style={markerPosition} aria-label="Selected location" />}
          </div>
          <div className="location-zoom-controls"><button type="button" onMouseDown={(event) => event.stopPropagation()} onClick={(event) => { event.stopPropagation(); changeMapZoom(0.5); }} aria-label="Zoom in">+</button><button type="button" onMouseDown={(event) => event.stopPropagation()} onClick={(event) => { event.stopPropagation(); changeMapZoom(-0.5); }} aria-label="Zoom out">−</button></div>
        </div>
        {value.latitude !== null && value.longitude !== null && <div className="location-coordinates">{value.latitude}, {value.longitude}</div>}
        {searchError && <small className="location-error">{searchError}</small>}
        <a className="location-attribution" href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">© OpenStreetMap contributors</a>
        <button type="button" className="location-confirm-button" onClick={() => setMapOpen(false)}>Use this location</button>
      </section>
    </div>, document.body)}
  </div>;
}

function LocationPicker({ text, value, onTextChange, onChange }: { text: string; value: LocationDraft; onTextChange: (value: string) => void; onChange: (value: LocationDraft) => void }) {
  const [query, setQuery] = useState("");
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState("");
  const [mapOpen, setMapOpen] = useState(false);
  const mapElementRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const markerRef = useRef<L.Marker | null>(null);
  const locationRequestRef = useRef<AbortController | null>(null);
  const onLocationChangeRef = useRef(onChange);
  onLocationChangeRef.current = onChange;

  useEffect(() => {
    if (!mapOpen || !mapElementRef.current || mapRef.current) return;
    const hasLocation = value.latitude !== null && value.longitude !== null;
    const center: L.LatLngExpression = hasLocation ? [value.latitude!, value.longitude!] : [51.1657, 10.4515];
    const map = L.map(mapElementRef.current, { zoomControl: true }).setView(center, hasLocation ? 10 : 4);
    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19, attribution: "© OpenStreetMap contributors" }).addTo(map);
    map.on("click", (event) => {
      locationRequestRef.current?.abort();
      locationRequestRef.current = null;
      setSearching(false);
      onLocationChangeRef.current({ latitude: event.latlng.lat, longitude: event.latlng.lng });
    });
    mapRef.current = map;
    const resizeTimer = window.setTimeout(() => map.invalidateSize(), 0);
    if (!hasLocation && text.trim()) void searchAddress(text, false);
    return () => {
      window.clearTimeout(resizeTimer);
      locationRequestRef.current?.abort();
      locationRequestRef.current = null;
      map.remove(); mapRef.current = null; markerRef.current = null;
    };
  }, [mapOpen]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || value.latitude === null || value.longitude === null) { markerRef.current?.remove(); markerRef.current = null; return; }
    const position: L.LatLngExpression = [value.latitude, value.longitude];
    if (!markerRef.current) markerRef.current = L.marker(position).addTo(map);
    else markerRef.current.setLatLng(position);
  }, [mapOpen, value.latitude, value.longitude]);

  async function searchAddress(addressQuery = query, updateText = true) {
    if (!addressQuery.trim()) return;
    locationRequestRef.current?.abort();
    const controller = new AbortController();
    locationRequestRef.current = controller;
    setSearching(true); setSearchError("");
    try {
      const results = await searchMapLocations(addressQuery.trim(), controller.signal);
      const result = results[0];
      if (controller.signal.aborted || locationRequestRef.current !== controller) return;
      if (!result) throw new Error("No location found");
      const location = { latitude: Number(result.lat), longitude: Number(result.lon) };
      onLocationChangeRef.current(location);
      if (updateText) { onTextChange(result.label); setQuery(result.label); }
      mapRef.current?.setView([location.latitude, location.longitude], updateText ? 15 : 10);
    } catch (error: unknown) {
      if (!controller.signal.aborted) setSearchError(error instanceof Error ? error.message : "Address search failed");
    } finally {
      if (locationRequestRef.current === controller) { locationRequestRef.current = null; setSearching(false); }
    }
  }

  async function confirmLocation() {
    if (value.latitude === null || value.longitude === null) return;
    const selectedLocation = { ...value };
    locationRequestRef.current?.abort();
    const controller = new AbortController();
    locationRequestRef.current = controller;
    setSearching(true); setSearchError("");
    try {
      const result = await reverseMapLocation(selectedLocation.latitude!, selectedLocation.longitude!, controller.signal);
      if (controller.signal.aborted || locationRequestRef.current !== controller) return;
      if (!result?.label) throw new Error("No place name found at this location. Please select a nearby point.");
      onLocationChangeRef.current(selectedLocation);
      onTextChange(result.label);
      setQuery(result.label);
      setMapOpen(false);
    } catch (error: unknown) {
      if (!controller.signal.aborted) setSearchError(error instanceof Error ? error.message : "Could not find the name of this location.");
    } finally {
      if (locationRequestRef.current === controller) { locationRequestRef.current = null; setSearching(false); }
    }
  }

  return <div className="location-picker">
    <div className="location-input-row"><input value={text} onChange={(event) => { onTextChange(event.target.value); onChange({ latitude: null, longitude: null }); }} placeholder="City, region, country" aria-label="Place" /><button type="button" className="location-open-button" onClick={() => { setQuery(text); setSearchError(""); setSearching(false); setMapOpen(true); }} aria-label="Open map location picker">Map</button></div>
    {mapOpen && createPortal(<div className="location-modal-backdrop" role="presentation" onKeyDown={event => { event.stopPropagation(); if (event.key === "Escape") setMapOpen(false); }} onMouseDown={(event) => { if (event.currentTarget === event.target) setMapOpen(false); }}>
      <section className="location-modal" role="dialog" aria-modal="true" aria-label="Choose location">
        <div className="location-modal-heading"><div><strong>Choose location</strong><small>Search an address or click the map</small></div><button type="button" className="location-modal-close" onClick={() => setMapOpen(false)} aria-label="Close location picker">×</button></div>
        <div className="location-search-row"><input value={query} onChange={(event) => setQuery(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); void searchAddress(); } }} placeholder="Search an address" aria-label="Search an address" /><button type="button" className="location-search-button" onClick={() => void searchAddress()} disabled={searching}>{searching ? "…" : "Search"}</button></div>
        <div ref={mapElementRef} className="location-map" role="application" aria-label="Choose location on map" />
        {value.latitude !== null && value.longitude !== null && <div className="location-coordinates">{value.latitude}, {value.longitude}</div>}
        {searchError && <small className="location-error">{searchError}</small>}
        <a className="location-attribution" href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">© OpenStreetMap contributors</a>
        <button type="button" className="location-confirm-button" onClick={() => void confirmLocation()} disabled={searching || value.latitude === null || value.longitude === null}>Use this location</button>
      </section>
    </div>, document.body)}
  </div>;
}

function PersonDetailsFields({ personDraft, setPersonDraft, onImageBusyChange, readOnly = false }: {
  personDraft: PersonDraft;
  setPersonDraft: Dispatch<SetStateAction<PersonDraft>>;
  onImageBusyChange?: (busy: boolean) => void;
  readOnly?: boolean;
}) {
  const deathDetailsId = useId();
  const resolvedLifeStatus = getDraftLifeStatus(personDraft);
  const deathDetailsVisible = resolvedLifeStatus === 'deceased';
  const [imageError, setImageError] = useState("");
  const imageUploadsRef = useRef(0);
  async function selectPersonImages(files: FileList | File[] | undefined) {
    if (!personDraft) return;
    const imageFiles = Array.from(files || []).filter((file) => file.type.startsWith("image/"));
    if (imageFiles.length === 0) return;
    setImageError("");
    try {
      imageUploadsRef.current += 1;
      onImageBusyChange?.(true);
      const newImages = await Promise.all(imageFiles.map(readImage));
      setPersonDraft(current => ({
        ...current,
        images: [...current.images, ...newImages],
        primaryImageId: current.primaryImageId || newImages[0]?.id || "",
        avatar: current.avatar || newImages[0]?.src || "",
      }));
    } catch (imageError: unknown) {
      console.error("Image could not be read", imageError);
      setImageError("That image could not be added.");
    } finally {
      imageUploadsRef.current -= 1;
      onImageBusyChange?.(imageUploadsRef.current > 0);
    }
  }

  function setPrimaryImage(imageId: string) {
    if (!personDraft) return;
    const image = personDraft.images.find((value) => value.id === imageId);
    setPersonDraft({ ...personDraft, primaryImageId: imageId, avatar: image?.src || "" });
  }

  function removePersonImage(imageId: string) {
    if (!personDraft) return;
    const images = personDraft.images.filter((image) => image.id !== imageId);
    const primaryImageId = personDraft.primaryImageId === imageId ? images[0]?.id || "" : personDraft.primaryImageId;
    setPersonDraft({ ...personDraft, images, primaryImageId, avatar: images.find((image) => image.id === primaryImageId)?.src || "" });
  }

  return <div className="person-details-fields">
            <fieldset className="person-details-group">
              <legend>Person</legend>
            <label>
              Name
              <input readOnly={readOnly} maxLength={300} required value={personDraft.name} onChange={(event) => setPersonDraft({ ...personDraft, name: event.target.value })} />
            </label>
            <label>
              Gender
              <SearchableSelect disabled={readOnly} aria-label="Gender" value={personDraft.gender} onChange={(event) => setPersonDraft({ ...personDraft, gender: event.target.value as PersonDraft["gender"] })}>
                {genderValues.map(value => <option key={value} value={value}>{genderLabels[value]}</option>)}
              </SearchableSelect>
            </label>
            <div>
              <LifeStatusSelector disabled={readOnly} value={personDraft.lifeStatus || 'automatic'} onChange={lifeStatus => {
                setPersonDraft({ ...personDraft, lifeStatus, deceased: lifeStatus === 'deceased' });
              }} />
              {personDraft.lifeStatus === 'automatic' && <small className="person-life-status-hint">Automatic: {resolvedLifeStatus === 'living' ? 'Living' : resolvedLifeStatus === 'deceased' ? 'Deceased' : 'Unknown'}. You can choose a status manually.</small>}
            </div>
            </fieldset>
            <fieldset className="person-details-group">
              <legend>Birth</legend>
            <label>
              Birth date
                  <input readOnly={readOnly} value={personDraft.birthday} onChange={(event) => setPersonDraft({ ...personDraft, birthday: event.target.value })} placeholder={`e.g. ${getBirthDateExample()}`} />
            </label>
            <label>
              Birth place
              {readOnly ? <div className="location-picker"><div className="location-input-row"><input readOnly value={personDraft.birthPlace} aria-label="Birth place" /></div></div> : <LocationPicker text={personDraft.birthPlace} value={personDraft.birthLocation} onTextChange={(birthPlace) => setPersonDraft((draft) => draft && ({ ...draft, birthPlace }))} onChange={(birthLocation) => setPersonDraft((draft) => draft && ({ ...draft, birthLocation }))} />}
            </label>
            </fieldset>
            <fieldset className="person-details-group">
              <legend className="person-death-legend">
                <label className="person-death-toggle">
                  <span>Death</span>
                  <input disabled={readOnly} type="checkbox" role="switch" aria-label="Deceased" aria-controls={deathDetailsId} aria-expanded={deathDetailsVisible} checked={deathDetailsVisible} onChange={(event) => setPersonDraft({ ...personDraft, deceased: event.target.checked, lifeStatus: event.target.checked ? 'deceased' : 'living' })} />
                  <span className="person-death-switch" aria-hidden="true" />
                </label>
              </legend>
            {deathDetailsVisible && <div id={deathDetailsId} className="person-death-fields">
            <label>
              Death date
                  <input readOnly={readOnly} value={personDraft.deathDate} onChange={(event) => setPersonDraft({ ...personDraft, deathDate: event.target.value })} placeholder="dd.mm.yyyy (optional)" />
            </label>
            <label>
              Death place
              {readOnly ? <div className="location-picker"><div className="location-input-row"><input readOnly value={personDraft.deathPlace} aria-label="Death place" /></div></div> : <LocationPicker text={personDraft.deathPlace} value={personDraft.deathLocation} onTextChange={(deathPlace) => setPersonDraft((draft) => draft && ({ ...draft, deathPlace }))} onChange={(deathLocation) => setPersonDraft((draft) => draft && ({ ...draft, deathLocation }))} />}
            </label>
            </div>}
            </fieldset>
            <AdditionalPersonFields draft={personDraft} setDraft={setPersonDraft} readOnly={readOnly} />
            <fieldset className="person-details-group">
              <legend>Notes</legend>
              <textarea readOnly={readOnly} aria-label="Notes" value={personDraft.notes} onChange={(event) => setPersonDraft({ ...personDraft, notes: event.target.value })} rows={3} placeholder={readOnly ? undefined : "Add notes about this person…"} />
            </fieldset>
            <fieldset className="person-details-group person-images-editor">
              <legend>Images <span className="person-details-count">{personDraft.images.length}</span></legend>
              {!readOnly && <label className="image-upload-dropzone">
                <input type="file" accept="image/*" multiple onChange={(event) => { void selectPersonImages(event.target.files || undefined); event.currentTarget.value = ""; }} />
                <span className="image-upload-icon" aria-hidden="true">＋</span>
                <span><strong>Add images</strong><small>Choose one or more files</small></span>
              </label>}
              {personDraft.images.length > 0 && (
                <div className="person-image-grid" aria-label="Saved person images">
                  {personDraft.images.map((image) => (
                    <div className={`person-image-item${personDraft.primaryImageId === image.id ? " is-primary" : ""}`} key={image.id}>
                      <label className="person-image-choice">
                        <img src={image.src} alt={image.name} />
                        <span className="person-image-primary">
                          <input disabled={readOnly} type="radio" name={`primary-person-image-${deathDetailsId}`} checked={personDraft.primaryImageId === image.id} onChange={() => setPrimaryImage(image.id)} />
                          <span>Card image</span>
                        </span>
                      </label>
                      {!readOnly && <button type="button" className="person-image-remove" onClick={() => removePersonImage(image.id)} aria-label={`Remove ${image.name}`}>×</button>}
                    </div>
                  ))}
                </div>
              )}
            </fieldset>
    {imageError && <p role="alert" className="location-error">{imageError}</p>}
  </div>;
}

export default function FamilyTreePage({ sourceUrl = DEFAULT_SOURCE_URL }: FamilyTreePageProps) {
  const [research, setResearch] = useState<ResearchData>(emptyResearchData);
  const researchRef = useRef<ResearchData>(research);
  function replaceResearch(value: ResearchData) { researchRef.current = value; setResearch(value); }
  const [relationshipTypes, setRelationshipTypes] = useState<RelationshipTypeDefinition[]>([]);
  const relationshipTypesRef = useRef<RelationshipTypeDefinition[]>([]);
  function replaceRelationshipTypes(definitions: RelationshipTypeDefinition[]) {
    relationshipTypesRef.current = definitions;
    setRelationshipTypes(definitions);
  }
  const chartContainerRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<Chart | null>(null);
  const cardRef = useRef<any>(null);
  const navigate = useNavigate();
  const editorTarget = useSearch({ from: '/editor' });
  const editorLocation = useLocation();
  const [data, setData] = useState<Data>([]);
  const [mainId, setMainId] = useState("");
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [chartResetVersion, setChartResetVersion] = useState(0);
  const chartLifecycleKey = getChartLifecycleKey(loading, chartResetVersion);
  const [selectedPersonId, setSelectedPersonId] = useState<string | null>(null);
  const selectedPersonIdRef = useRef<string | null>(null);
  const [personDraft, setPersonDraft] = useState<PersonDraft | null>(null);
  const personDraftRef = useRef<PersonDraft | null>(null);
  const dataRef = useRef<Data>([]);
  const lastQueuedDraftRef = useRef("");
  const personSaveTimerRef = useRef<number | null>(null);
  const personSaveQueueRef = useRef<Promise<void>>(Promise.resolve());
  const flushPersonDraftRef = useRef<() => void>(() => {});
  personDraftRef.current = personDraft;
  dataRef.current = data;
  const [ancestryDepth, setAncestryDepth] = useState(30);
  const [progenyDepth, setProgenyDepth] = useState(30);
  const [showAllPeople, setShowAllPeople] = useState(true);
  const [showCardEvents, setShowCardEvents] = useState(() => typeof window !== "undefined" && window.localStorage.getItem("gedflow-show-card-events") === "true");
  const [showLayoutDebug, setShowLayoutDebug] = useState(false);
  const [dimDeceasedPeople, setDimDeceasedPeople] = useState(() => {
    try { return window.localStorage.getItem("gedflow-dim-deceased-people") === "true"; }
    catch { return false; }
  });
  useEffect(() => {
    try { window.localStorage.setItem("gedflow-dim-deceased-people", String(dimDeceasedPeople)); }
    catch { /* The display preference still works when browser storage is unavailable. */ }
  }, [dimDeceasedPeople]);
  const [layoutMode, setLayoutMode] = useState<LayoutMode>("detailed");
  const [pendingImport, setPendingImport] = useState<ImportLayoutChoice | null>(null);
  const [importDestinationFile, setImportDestinationFile] = useState<File | null>(null);
  const appendingImportRef = useRef(false);
  const [locatingRoot, setLocatingRoot] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(() => typeof window === "undefined" || !window.matchMedia("(max-width: 700px)").matches);
  const [guestDataSaved, setGuestDataSaved] = useState(false);
  const [createPersonOpen, setCreatePersonOpen] = useState(false);
  const [personToDelete, setPersonToDelete] = useState<{ id: string; name: string } | null>(null);
  const [personDeleteBusy, setPersonDeleteBusy] = useState(false);
  const deletingPersonRef = useRef(false);
  const [creationContext, setCreationContext] = useState<{ id: string; name: string } | null>(null);
  const creatingPersonRef = useRef(false);
  const startNewTreeRef = useRef(window.sessionStorage.getItem("gedflow-start-new-tree") === "true");
  const [guestDataConfirmOpen, setGuestDataConfirmOpen] = useState(false);
  const [guestDataDeleteBusy, setGuestDataDeleteBusy] = useState(false);
  const [gedflowExportOpen, setGedflowExportOpen] = useState(false);
  const [exportFormat, setExportFormat] = useState<'gedflow' | 'gedcom'>('gedflow');
  const [includeExportResearch, setIncludeExportResearch] = useState(true);
  const exportDialogRef = useRef<HTMLElement>(null);
  const [includeExportLayout, setIncludeExportLayout] = useState(false);
  const [includeExportHistory, setIncludeExportHistory] = useState(false);
  const [exportBusy, setExportBusy] = useState(false);
  const [exportHistoryArchive, setExportHistoryArchive] = useState<HistoryArchive | null>(null);
  const [exportHistoryLoading, setExportHistoryLoading] = useState(false);
  const [exportHistoryError, setExportHistoryError] = useState(false);
  const [accountTreeId, setAccountTreeId] = useState<string | null>(() => editorTarget.treeId === 'guest:current' ? null : editorTarget.treeId || (typeof window === "undefined" ? null : window.localStorage.getItem("gedflow-active-tree-id")));
  const [activeTreeStorage, setActiveTreeStorage] = useState<"guest" | "account" | null>(() => editorTarget.treeId === 'guest:current' ? 'guest' : editorTarget.treeId || (typeof window !== "undefined" && window.localStorage.getItem("gedflow-active-tree-id")) ? "account" : null);
  const [accountTreeReadOnly, setAccountTreeReadOnly] = useState(false);
  const [treeTitle, setTreeTitle] = useState('Family tree');
  const [collaborationRole, setCollaborationRole] = useState('');
  const readOnlyTree = activeTreeStorage === 'account' && accountTreeReadOnly;
  const readOnlyTreeRef = useRef(readOnlyTree);
  readOnlyTreeRef.current = readOnlyTree;
  const session = authClient.useSession();

  useEffect(() => {
    window.localStorage.setItem("gedflow-show-card-events", String(showCardEvents));
    chartContainerRef.current?.classList.toggle("show-card-events", showCardEvents);
  }, [showCardEvents]);
  const [accountEmail, setAccountEmail] = useState("");
  const [accountPassword, setAccountPassword] = useState("");
  const [accountPasswordConfirmation, setAccountPasswordConfirmation] = useState("");
  const [accountName, setAccountName] = useState("");
  const [accountUsername, setAccountUsername] = useState("");
  const [accountBusy, setAccountBusy] = useState(false);
  const [accountMode, setAccountMode] = useState<"sign-in" | "sign-up">("sign-in");
  const [accountMessage, setAccountMessage] = useState<string | null>(null);
  const [accountOpen, setAccountOpen] = useState(false);
  const accountPopupRef = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!accountOpen) return;
    const trigger = document.querySelector<HTMLButtonElement>('.account-trigger[aria-controls="account-popup"]');
    accountPopupRef.current?.querySelector<HTMLInputElement>('input')?.focus();
    const dismiss = (event: PointerEvent) => {
      if (event.target instanceof Node && !accountPopupRef.current?.contains(event.target) && !trigger?.contains(event.target)) setAccountOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.preventDefault(); flushSync(() => setAccountOpen(false)); trigger?.focus(); }
    };
    document.addEventListener('pointerdown', dismiss);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', dismiss);
      document.removeEventListener('keydown', onKey);
    };
  }, [accountOpen]);
  const [graphUpdating, setGraphUpdating] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState<SettingsTab>(() => {
    try {
      const saved = window.sessionStorage.getItem('gedflow-editor-settings-tab');
      if (saved === 'file' || saved === 'view' || saved === 'history' || saved === 'graph' || saved === 'statistics') return saved;
    } catch { /* Storage restrictions should not prevent opening the editor. */ }
    return 'view';
  });
  useEffect(() => {
    try { window.sessionStorage.setItem('gedflow-editor-settings-tab', settingsTab); }
    catch { /* Keep tab switching available when browser storage is blocked. */ }
  }, [settingsTab]);
  const [personEditorTab, setPersonEditorTab] = useState<PersonEditorTab>("details");
  const [historyVersion, setHistoryVersion] = useState(0);
  const [historyRevision, setHistoryRevision] = useState<number | undefined>();
  const [pendingLayoutUpdate, setPendingLayoutUpdate] = useState<{ result: LayoutResponse; mainId: string; cacheKey: Awaited<ReturnType<typeof createLayoutCacheKey>> } | null>(null);
  const [graphAnimationId, setGraphAnimationId] = useState(0);
  const [graphLoaderFading, setGraphLoaderFading] = useState(false);
  const graphUpdateStartedRef = useRef(false);
  const graphUpdateDoneRef = useRef(false);
  const graphUpdateFinishedAtRef = useRef<number | null>(null);
  const graphAnimationCompletionRef = useRef<{ promise: Promise<void>; resolve: () => void } | null>(null);
  const graphFadeTimerRef = useRef<number | null>(null);
  const [toast, setToast] = useState<Toast | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const locateRootTimerRef = useRef<number | null>(null);
  const layoutRequestSequenceRef = useRef(0);
  const settingsSwitchSequenceRef = useRef(0);
  const latestLayoutRequestRef = useRef<Promise<Data | null> | null>(null);
  const remoteMainIdRef = useRef("");
  const remoteSettingsKeyRef = useRef("");
  const renderedTopologySignatureRef = useRef("");
  const renderedSettingsKeyRef = useRef("");
  const renderedLayoutInputRef = useRef("");
  const defaultGedcomRef = useRef<File | null>(null);
  const activeLayoutAbortRef = useRef<AbortController | null>(null);
  const pendingLayoutDataRef = useRef<Data | null>(null);
  const lastLayoutResponseRef = useRef<LayoutResponse | null>(null);
  const bypassSharedLayoutRef = useRef(false);
  const remoteSyncQueueRef = useRef<Promise<void>>(Promise.resolve());
  const editAllowedRef = useRef(true);
  const liveTreeId = activeTreeStorage === 'account' ? accountTreeId : null;
  const activeAccountScopeRef = useRef({ treeId: liveTreeId, userId: session.data?.user.id });
  const editorMountedRef = useRef(true);
  const exportTreeId = activeTreeStorage === 'account' && accountTreeId ? accountTreeId : 'guest:current';
  const exportScopeKey = JSON.stringify([activeTreeStorage, exportTreeId, session.data?.user.id, readOnlyTree]);
  const exportSessionRef = useRef({ scope: exportScopeKey, treeId: exportTreeId, open: false });
  const exportArchiveSessionRef = useRef<typeof exportSessionRef.current | null>(null);
  if (exportSessionRef.current.scope !== exportScopeKey) exportSessionRef.current = { scope: exportScopeKey, treeId: exportTreeId, open: false };
  const isCurrentExport = (request: typeof exportSessionRef.current) => editorMountedRef.current && request.open && exportSessionRef.current === request;
  useEffect(() => { closeTreeExport(); }, [exportScopeKey]);
  if (activeAccountScopeRef.current.treeId !== liveTreeId || activeAccountScopeRef.current.userId !== session.data?.user.id) {
    activeAccountScopeRef.current = { treeId: liveTreeId, userId: session.data?.user.id };
  }
  useEffect(() => {
    editorMountedRef.current = true;
    return () => { editorMountedRef.current = false; };
  }, []);
  const collaboration = useCollaboration(liveTreeId, session.data?.user.id, selectedPersonId, readOnlyTree,
    () => personSaveQueueRef.current,
    async (revision, role, source) => {
      const requestScope = activeAccountScopeRef.current;
      const isCurrent = () => editorMountedRef.current && activeAccountScopeRef.current === requestScope
        && requestScope.treeId === source.treeId && requestScope.userId === source.userId;
      if (!isCurrent()) return;
      const roleChanged = collaborationRole !== role;
      setCollaborationRole(role);
      if (!liveTreeId || (!roleChanged && knownTreeRevision(liveTreeId) === revision)) return;
      remoteSyncQueueRef.current = remoteSyncQueueRef.current.catch(() => {}).then(async () => {
        if (!isCurrent()) return;
        await personSaveQueueRef.current;
        if (!isCurrent()) return;
        if (!roleChanged && knownTreeRevision(liveTreeId) === revision) return;
        const tree = await getAccountTree(liveTreeId, isCurrent);
        if (!isCurrent()) return;
        if (!tree) throw new Error('Access to this tree was removed.');
        const next = parseGedflowJson(tree.data);
        replaceRelationshipTypes(readRelationshipTypeDefinitions(tree.data));
        replaceResearch(readResearchData(tree.data));
        setTreeTitle(tree.title);
        readOnlyTreeRef.current = tree.role === 'viewer';
        setAccountTreeReadOnly(tree.role === 'viewer');
        if (tree.role === 'viewer') { setHistoryOpen(false); setIncludeExportHistory(false); setExportHistoryArchive(null); }
        setHistoryVersion(value => value + 1);
        if (selectedPersonIdRef.current && !next.some(person => person.id === selectedPersonIdRef.current)) setSelectedPersonId(null);
        if (!next.length) { displayEmptyTree(); return; }
        dataRef.current = next;
        if (getTopologySignature(next) === renderedTopologySignatureRef.current && applyDataWithoutRelayout(next)) return;
        await requestAndRenderLayout(next, next.some(person => person.id === mainId) ? mainId : getInitialMainId(next));
      });
      try { await remoteSyncQueueRef.current; } catch { if (isCurrent()) showToast('warning', 'Live changes could not be loaded. Reload this tree before editing.'); }
    },
    source => {
      if (!editorMountedRef.current || activeAccountScopeRef.current.treeId !== source.treeId || activeAccountScopeRef.current.userId !== source.userId) return;
      setAccountTreeReadOnly(true); setSelectedPersonId(null); displayEmptyTree(); showToast('warning', 'Your session or access to this tree ended. Sign in again to continue.');
    }, !loading);
  editAllowedRef.current = collaboration.canEditSelected;
  const selectedEditStatus = collaboration.presence.find(item => item.personId === selectedPersonId && item.userId !== session.data?.user.id);
  const readOnlyDraftKey = collaboration.canEditSelected ? '' : JSON.stringify(data.find(person => person.id === selectedPersonId));

  const exportSizeSummary = useMemo(() => {
    if (!gedflowExportOpen || exportFormat !== 'gedflow') return null;
    const tree = chartRef.current?.store.getTree();
    const layout = tree?.graph_links ? serializeLayoutTree(tree, tree.graph_links, data) : undefined;
    const researchOptions = { title: treeTitle, research, includeResearch: includeExportResearch };
    const base = createGedflowJson(data, { relationshipTypes, ...researchOptions });
    const sizeOf = (document: ReturnType<typeof createGedflowJson>) => new TextEncoder().encode(JSON.stringify(document, null, 2)).byteLength;
    const baseBytes = sizeOf(base);
    const layoutBytes = layout ? sizeOf(createGedflowJson(data, { layout, relationshipTypes, ...researchOptions })) : baseBytes;
    const history = exportArchiveSessionRef.current === exportSessionRef.current ? exportHistoryArchive : null;
    const historyBytes = history ? sizeOf(createGedflowJson(data, { history, relationshipTypes, ...researchOptions })) : null;
    const bothBytes = layout && history ? sizeOf(createGedflowJson(data, { layout, history, relationshipTypes, ...researchOptions })) : null;
    const increase = (bytes: number | null) => bytes === null ? null : {
      bytes: Math.max(0, bytes - baseBytes),
      percent: baseBytes ? Math.round((bytes - baseBytes) / baseBytes * 100) : 0,
    };
    const selectedBytes = includeExportLayout && includeExportHistory
      ? bothBytes ?? (history ? historyBytes : layoutBytes)
      : includeExportLayout ? layoutBytes
      : includeExportHistory ? historyBytes ?? baseBytes
      : baseBytes;
    return { layout: increase(layoutBytes), history: increase(historyBytes), selectedBytes: selectedBytes ?? baseBytes };
  }, [data, exportHistoryArchive, exportScopeKey, gedflowExportOpen, exportFormat, includeExportResearch, includeExportHistory, includeExportLayout, relationshipTypes, research, treeTitle]);

  useEffect(() => {
    if (!gedflowExportOpen) return;
    const previous = document.activeElement as HTMLElement | null;
    const dialog = exportDialogRef.current;
    dialog?.querySelector<HTMLInputElement>('input:not(:disabled)')?.focus();
    const trapFocus = (event: KeyboardEvent) => {
      if (event.key !== 'Tab' || !dialog) return;
      const controls = [...dialog.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled)')];
      const first = controls[0], last = controls.at(-1);
      if (event.shiftKey && (document.activeElement === first || !dialog.contains(document.activeElement))) { event.preventDefault(); last?.focus(); }
      else if (!event.shiftKey && (document.activeElement === last || !dialog.contains(document.activeElement))) { event.preventDefault(); first?.focus(); }
    };
    document.addEventListener('keydown', trapFocus);
    return () => { document.removeEventListener('keydown', trapFocus); if (previous?.isConnected) previous.focus(); };
  }, [gedflowExportOpen]);

  function formatExportBytes(bytes: number) {
    if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
    if (bytes >= 1024) return `${(bytes / 1024).toFixed(0)} KB`;
    return `${bytes} B`;
  }

  async function loadExportHistory() {
    const request = exportSessionRef.current;
    if (readOnlyTree || !isCurrentExport(request)) return;
    if (exportHistoryLoading || (exportHistoryArchive && exportArchiveSessionRef.current === request)) return;
    setExportHistoryLoading(true);
    setExportHistoryError(false);
    try {
      const archive = await exportTreeHistoryArchive(request.treeId);
      if (!isCurrentExport(request)) return;
      exportArchiveSessionRef.current = request;
      setExportHistoryArchive(archive);
    } catch (error) {
      if (!isCurrentExport(request)) return;
      console.error("Version history could not be loaded for export", error);
      setExportHistoryError(true);
    } finally {
      if (isCurrentExport(request)) setExportHistoryLoading(false);
    }
  }

  function applyPendingLayoutUpdate() {
    const pending = pendingLayoutUpdate;
    const chart = chartRef.current;
    if (!pending || !chart) return;
    const computedTree = hydrateLayoutTree(pending.result.tree, pending.result.data);
    chart.updateData(pending.result.data).updateMainId(pending.mainId).applyComputedTree(computedTree, { initial: false, tree_position: "inherit" });
    chart.setSelectedPersonId(selectedPersonIdRef.current);
    setData(pending.result.data);
    remoteMainIdRef.current = pending.mainId;
    remoteSettingsKeyRef.current = `${layoutMode}:${showAllPeople}:${ancestryDepth}:${progenyDepth}`;
    renderedTopologySignatureRef.current = getTopologySignature(pending.result.data);
    renderedSettingsKeyRef.current=`${layoutMode}:${showAllPeople}:${ancestryDepth}:${progenyDepth}`;
    renderedLayoutInputRef.current=stableSerializeLayoutInput(getLayoutCacheDataInput(pending.result.data,{show_all_people:true}));
    if (!readOnlyTreeRef.current) void Promise.all([
      saveCachedLayout(pending.cacheKey, pending.result.tree, { backend: false }),
      createLayoutCacheKey(pending.cacheKey.treeKey, pending.result.data, currentLayoutSettings(pending.mainId, layoutMode, showAllPeople, ancestryDepth, progenyDepth))
        .then((key) => { if (!readOnlyTreeRef.current) return saveCachedLayout(key, pending.result.tree); }),
    ]).catch((cacheError) => console.warn("Could not save accepted background layout", cacheError));
    setPendingLayoutUpdate(null);
  }

  async function forceLayoutRefresh() {
    if (!data.length || !mainId) return;
    startGraphUpdate(false);
    await waitForGraphPaint();
    bypassSharedLayoutRef.current = true;
    try {
      await requestAndRenderLayout(data, mainId, layoutMode, showAllPeople, ancestryDepth, progenyDepth, "inherit");
    } catch (layoutError) {
      console.error("Forced layout refresh failed", layoutError);
      showToast("error", `The layout could not be refreshed${layoutError instanceof Error ? `: ${layoutError.message}` : ""}`);
    } finally { bypassSharedLayoutRef.current = false; finishGraphUpdate(); }
  }

  useEffect(() => {
    if (!pendingLayoutUpdate) return;
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === "Escape") applyPendingLayoutUpdate(); };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [pendingLayoutUpdate]);

  async function submitAccount(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (accountMode === "sign-up" && accountPassword !== accountPasswordConfirmation) {
      setAccountMessage("Passwords do not match.");
      return;
    }
    setAccountBusy(true);
    setAccountMessage(null);
    try {
      const loginIdentifier = accountEmail.trim();
      const result = accountMode === "sign-in"
        ? loginIdentifier.includes("@")
          ? await authClient.signIn.email({ email: loginIdentifier, password: accountPassword })
          : await authClient.signIn.username({ username: loginIdentifier.toLowerCase(), password: accountPassword })
        : await authClient.signUp.email({ name: accountName.trim() || accountUsername.trim(), username: accountUsername.trim().toLowerCase(), email: accountEmail, password: accountPassword, callbackURL: `${window.location.origin}/account` });
      if (result.error?.code === 'EMAIL_NOT_VERIFIED') {
        setAccountMessage('Verify your email address before signing in. Open Account to request a new verification email.');
        return;
      }
      if (result.error) throw new Error(result.error.message || "Authentication failed");
      if (result.data && 'twoFactorRedirect' in result.data && result.data.twoFactorRedirect) return;
      setAccountPassword("");
      setAccountPasswordConfirmation("");
      setAccountMessage(accountMode === "sign-in" ? "Signed in." : result.data?.token ? "Account created." : 'Account created. Check your email to verify your account.');
    } catch (authError: unknown) {
      console.error("Account authentication failed", authError);
      setAccountMessage("We couldn't sign you in. Check your details and try again.");
    } finally {
      setAccountBusy(false);
    }
  }

  async function migrateGuestTree() {
    if (!session.data?.user || !guestDataSaved || data.length === 0) return;
    setAccountBusy(true);
    try {
      const guestTree = await loadGuestTree();
      const created = await createAccountTree(guestTree?.title || getManualTreeTitle(data, mainId), data, relationshipTypesRef.current, researchRef.current);
      setAccountTreeId(created.id);
      setActiveTreeStorage("account");
      window.localStorage.setItem("gedflow-active-tree-id", created.id);
      const layoutSaved = await persistVisibleAccountLayout(created.id, data, mainId);
      await deleteGuestTree();
      setGuestDataSaved(false);
      setAccountMessage("Guest tree saved to your account.");
      showToast(layoutSaved ? 'success' : 'warning', layoutSaved ? 'Guest tree saved to your account' : 'Guest tree saved, but its positioning could not be saved permanently.');
    } catch (migrationError: unknown) {
      console.error("Guest tree migration failed", migrationError);
      setAccountMessage("Your guest tree could not be saved yet. Please try again.");
      showToast("error", "Guest tree could not be saved");
    } finally {
      setAccountBusy(false);
    }
  }

  async function persistTree(nextData: Data, nextMainId: string, title?: string, createNewAccountTree = false, operation = "update_tree", types = relationshipTypesRef.current, researchData = researchRef.current): Promise<{ storage: "account" | "guest"; treeId?: string }> {
    if (readOnlyTree && !createNewAccountTree) throw new Error('This shared tree is read-only.');
    if (session.data?.user && (createNewAccountTree || activeTreeStorage !== "guest")) {
      if (accountTreeId && !createNewAccountTree) {
        const result = await updateAccountTree(accountTreeId, nextData, undefined, operation === "update_person" || operation === "create_person" || operation === "delete_person" ? operation : "update_tree", types, researchData);
        if (!result.updated) throw new Error("The account tree could not be updated");
        await persistVisibleAccountLayout(accountTreeId, nextData, nextMainId);
        setHistoryVersion(version => version + 1);
        return { storage: "account", treeId: accountTreeId };
      } else {
        const nextTitle = title || getManualTreeTitle(nextData, nextMainId);
        const created = await createAccountTree(nextTitle, nextData, types, researchData);
        setTreeTitle(nextTitle);
        setAccountTreeId(created.id);
        setActiveTreeStorage("account");
        window.localStorage.setItem("gedflow-active-tree-id", created.id);
        await persistVisibleAccountLayout(created.id, nextData, nextMainId);
        setHistoryVersion(version => version + 1);
        return { storage: "account", treeId: created.id };
      }
    }
    const guestTree = await loadGuestTree();
    const nextTitle = title || guestTree?.title || getManualTreeTitle(nextData, nextMainId);
    await saveGuestTree(nextData, nextMainId, undefined, operation, nextTitle, types, researchData);
    setTreeTitle(nextTitle);
    setActiveTreeStorage("guest");
    setGuestDataSaved(true);
    setHistoryVersion(version => version + 1);
    return { storage: "guest" };
  }

  async function saveRelationshipTypes(definitions: RelationshipTypeDefinition[]) {
    flushPersonDraft();
    const operation = personSaveQueueRef.current.then(async () => {
      await persistTree(dataRef.current, mainId, undefined, false, 'update_tree', definitions);
      replaceRelationshipTypes(definitions);
    });
    personSaveQueueRef.current = operation.catch(() => {});
    await operation;
    showToast('success', 'Relationship types saved');
  }

  async function refreshHistoryTree() {
    const accountTree = activeTreeStorage === "account" && accountTreeId ? await getAccountTree(accountTreeId) : null;
    const restoredGuest = !accountTree && activeTreeStorage === 'guest' ? await loadGuestTree() : null;
    const restoredData = accountTree ? parseGedflowJson(accountTree.data) : restoredGuest?.data;
    if (!restoredData) throw new Error("The tree is no longer available.");
    setTreeTitle(accountTree?.title || restoredGuest?.title || getManualTreeTitle(restoredData, mainId));
    replaceRelationshipTypes(accountTree ? readRelationshipTypeDefinitions(accountTree.data) : restoredGuest?.relationshipTypes || []);
    replaceResearch(accountTree ? readResearchData(accountTree.data) : restoredGuest?.research || emptyResearchData());
    setHistoryVersion(version => version + 1);
    setSelectedPersonId(null);
    setPendingLayoutUpdate(null);
    if (!restoredData.length) { displayEmptyTree(); showToast("success", "Earlier version restored"); return; }
    if (getTopologySignature(restoredData) === renderedTopologySignatureRef.current && applyDataWithoutRelayout(restoredData)) {
      showToast("success", "Earlier version restored");
      return;
    }
    startGraphUpdate();
    // The revision is already saved. Let the dialog close while the changed graph is laid out.
    void waitForGraphPaint().then(() => requestAndRenderLayout(restoredData, mainId, layoutMode, showAllPeople, ancestryDepth, progenyDepth, "fit", undefined, dataRef.current))
      .then(result => {
        if (!result) throw new Error("The restored tree could not be displayed. Reload the page.");
        showToast("success", "Earlier version restored");
      })
      .catch(error => {
        console.error("Restored tree layout failed", error);
        showToast("error", "The version was restored, but the graph could not be displayed. Reload the page.");
      })
      .finally(() => finishGraphUpdate());
  }

  function showToast(kind: ToastKind, message: string) {
    setToast({ kind, message });
    if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => {
      setToast(null);
      toastTimerRef.current = null;
    }, 3800);
  }

  function startGraphUpdate(synchronous = true) {
    if (graphUpdateStartedRef.current) return;
    graphUpdateStartedRef.current = true;
    graphUpdateDoneRef.current = false;
    graphUpdateFinishedAtRef.current = null;
    let resolveAnimation!: () => void;
    const promise = new Promise<void>((resolve) => { resolveAnimation = resolve; });
    graphAnimationCompletionRef.current = { promise, resolve: resolveAnimation };
    const update = () => {
      setGraphUpdating(true);
      setGraphAnimationId((current) => current + 1);
    };
    if (synchronous) flushSync(update);
    else update();
  }

  function finishGraphUpdate(immediate = false) {
    graphUpdateStartedRef.current = false;
    graphUpdateDoneRef.current = true;
    graphUpdateFinishedAtRef.current = document.querySelector<SVGSVGElement>(".graph-loading-compositor svg")?.getCurrentTime() ?? null;
    if (immediate) finishGraphAnimation("complete");
  }

  function finishGraphAnimation(stopAt: "midpoint" | "complete") {
    if (!graphUpdateDoneRef.current) {
      if (stopAt === "complete") setGraphAnimationId((current) => current + 1);
      return;
    }
    if (graphLoaderFading) return;
    const svg = document.querySelector<SVGSVGElement>(".graph-loading-compositor svg");
    svg?.setCurrentTime(stopAt === "midpoint" ? 1 : 2);
    svg?.pauseAnimations();
    setGraphLoaderFading(true);
    if (graphFadeTimerRef.current !== null) window.clearTimeout(graphFadeTimerRef.current);
    graphFadeTimerRef.current = window.setTimeout(() => {
      graphFadeTimerRef.current = null;
      setGraphUpdating(false);
      setGraphLoaderFading(false);
      graphAnimationCompletionRef.current?.resolve();
      graphAnimationCompletionRef.current = null;
    }, 500);
  }

  function waitForGraphAnimation() {
    return graphAnimationCompletionRef.current?.promise || Promise.resolve();
  }

    function waitForGraphPaint() {
    return new Promise<void>((resolve) => {
      window.requestAnimationFrame(() => window.requestAnimationFrame(() => resolve()));
    });
  }

  useEffect(() => () => {
    if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
    if (locateRootTimerRef.current !== null) window.clearTimeout(locateRootTimerRef.current);
    activeLayoutAbortRef.current?.abort();
  }, []);

  useEffect(() => {
    let cancelled = false;

    async function loadTree() {
      if (startNewTreeRef.current) {
        if (session.isPending) return;
        startNewTreeRef.current = false;
        replaceRelationshipTypes([]);
        replaceResearch(emptyResearchData());
        window.sessionStorage.removeItem("gedflow-start-new-tree");
        setTreeTitle('Family tree');
        setData([]);
        setMainId("");
        setActiveTreeStorage(null);
        setLoading(false);
        setCreatePersonOpen(true);
        return;
      }
      // Wait for authentication before loading a selected account tree. Loading
      // the sample first can leave its in-flight layout on a freshly opened tab.
      if (accountTreeId && session.isPending) return;
      if (session.data?.user && accountTreeId) {
        try {
          const accountTree = await getAccountTree(accountTreeId);
          if (accountTree?.data) {
            const normalizedData = parseGedflowJson(accountTree.data);
            if (cancelled) return;
            replaceRelationshipTypes(readRelationshipTypeDefinitions(accountTree.data));
            replaceResearch(readResearchData(accountTree.data));
            setTreeTitle(accountTree.title);
            setData(normalizedData);
            window.localStorage.setItem('gedflow-active-tree-id', accountTree.id);
            readOnlyTreeRef.current = accountTree.role === 'viewer';
            setAccountTreeReadOnly(accountTree.role === 'viewer');
            setCollaborationRole(accountTree.role || 'owner');
            if (accountTree.role === 'viewer') setIncludeExportHistory(false);
            setHistoryOpen(false);
            setMainId(getInitialMainId(normalizedData));
            setActiveTreeStorage("account");
            setGuestDataSaved(false);
            setLoading(false);
            return;
          }
          window.localStorage.removeItem("gedflow-active-tree-id");
          setAccountTreeId(null);
          setActiveTreeStorage(null);
        } catch (accountTreeError) {
          console.error("Account family tree load failed", accountTreeError);
          if (!cancelled) showToast("error", "We couldn't load your saved family tree. Please try again.");
        }
      }

      let guestTree: Awaited<ReturnType<typeof loadGuestTree>>;
      try {
        guestTree = await loadGuestTree();
      } catch (guestTreeError) {
        console.error('Guest family tree load failed', guestTreeError);
        if (!cancelled) {
          setLoading(false);
          showToast('error', 'Die gespeicherten Gastdaten konnten nicht gelesen werden. Sie wurden nicht überschrieben.');
        }
        return;
      }
      if (cancelled) return;
      if (guestTree) {
        setTreeTitle(guestTree.title || getManualTreeTitle(guestTree.data, guestTree.mainId || ''));
        replaceRelationshipTypes(guestTree.relationshipTypes || []);
        replaceResearch(guestTree.research || emptyResearchData());
        const normalizedData = normalizeChartData(guestTree.data);
        setData(normalizedData);
        setMainId(guestTree.mainId || getInitialMainId(normalizedData));
        setActiveTreeStorage("guest");
        setGuestDataSaved(true);
        setLoading(false);
        return;
      }

      try {
        const response = await fetch(sourceUrl);
        if (!response.ok) throw new Error(`Could not load family tree (${response.status})`);
        let loadedData: Data;
        let loadedTitle = getImportedTreeTitle(sourceUrl.split('/').pop() || 'Family tree');
        if (sourceUrl.toLowerCase().endsWith(".ged")) {
          const gedcomText = await response.text();
          defaultGedcomRef.current = new File([gedcomText], sourceUrl.split("/").pop() || "family-tree.ged", { type: "text/plain" });
          loadedData = normalizeChartData(parseGedcom(gedcomText));
          replaceRelationshipTypes(readGedcomRelationshipTypeDefinitions(gedcomText));
          replaceResearch(readGedcomResearchData(gedcomText));
        } else {
          const document = await response.json();
          loadedData = parseGedflowJson(document);
          loadedTitle = document?.tree?.title || loadedTitle;
          replaceRelationshipTypes(readRelationshipTypeDefinitions(document));
          replaceResearch(readResearchData(document));
        }
        if (!cancelled) {
          setTreeTitle(loadedTitle);
          setData(loadedData);
          setMainId(getInitialMainId(loadedData));
          setActiveTreeStorage(null);
        }
      } catch (loadError: unknown) {
        console.error("Family tree load failed", loadError);
        if (!cancelled) showToast("error", "We couldn't load the family tree. Please try again.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    void loadTree();

    return () => {
      cancelled = true;
      // Importing a logged-in tree changes accountTreeId while the chart is already rendered.
      // Leave the DOM intact so the data effect can update the existing chart without a reload.
    };
  }, [accountTreeId, session.data?.user?.id, session.isPending, sourceUrl]);

  useEffect(() => {
    if (!graphUpdating || graphLoaderFading) return;
    const startedAt = performance.now();
    let frameId = 0;
    const checkAnimationCheckpoint = () => {
      const svg = document.querySelector<SVGSVGElement>(".graph-loading-compositor svg");
      const animationTime = svg?.getCurrentTime() ?? (performance.now() - startedAt) / 1000;
      const updateIsDone = graphUpdateDoneRef.current;

      if (updateIsDone && graphUpdateFinishedAtRef.current !== null
        && graphUpdateFinishedAtRef.current <= 1 && animationTime >= 1 && animationTime < 2) {
        finishGraphAnimation("midpoint");
        return;
      }
      if (animationTime >= 2) {
        if (updateIsDone) finishGraphAnimation("complete");
        else setGraphAnimationId((current) => current + 1);
        return;
      }
      frameId = window.requestAnimationFrame(checkAnimationCheckpoint);
    };
    frameId = window.requestAnimationFrame(checkAnimationCheckpoint);
    return () => {
      window.cancelAnimationFrame(frameId);
    };
  }, [graphAnimationId, graphLoaderFading, graphUpdating]);

  useEffect(() => {
    if (!guestDataSaved) return;

    let storageWarningShown = false;
    const markActivity = () => {
      void touchGuestTree().catch(() => {
        if (storageWarningShown) return;
        storageWarningShown = true;
        showToast("warning", "Browser storage is unavailable; guest data is only held in memory.");
      });
    };
    const checkExpiry = () => {
      void isGuestTreeActive().then((active) => {
        if (!active) {
          replaceRelationshipTypes([]);
          replaceResearch(emptyResearchData());
          setGuestDataSaved(false);
          setActiveTreeStorage(null);
          setData([]);
          setMainId("");
          showToast("info", "Guest data expired and was deleted after inactivity.");
        }
      });
    };

    window.addEventListener("pointerdown", markActivity);
    window.addEventListener("keydown", markActivity);
    window.addEventListener("touchstart", markActivity);
    window.addEventListener("beforeunload", warnBeforeClose);
    window.addEventListener("pagehide", deleteOnPageHide);
    const expiryTimer = window.setInterval(checkExpiry, 60_000);

    return () => {
      window.removeEventListener("pointerdown", markActivity);
      window.removeEventListener("keydown", markActivity);
      window.removeEventListener("touchstart", markActivity);
      window.removeEventListener("beforeunload", warnBeforeClose);
      window.removeEventListener("pagehide", deleteOnPageHide);
      window.clearInterval(expiryTimer);
    };

    function warnBeforeClose(event: BeforeUnloadEvent) {
      event.preventDefault();
      event.returnValue = "Guest data will be deleted when this tab closes.";
    }

    function deleteOnPageHide() {
      void deleteGuestTree();
    }
  }, [guestDataSaved]);

  useEffect(() => {
    const selectedPerson = data.find((person) => person.id === selectedPersonId);
    if (!selectedPerson) {
      setPersonDraft(null);
      return;
    }
    const notes = selectedPerson.data.notes;
    const images = getPersonImages(selectedPerson);
    const birthEvent = getPersonEvent(selectedPerson, "BIRT");
    const deathEvent = getPersonEvent(selectedPerson, "DEAT");
    const draft: PersonDraft = {
      ...getAdditionalPersonDetails(selectedPerson),
      personId: selectedPerson.id,
      name: getDisplayName(selectedPerson),
      birthday: getBirthDate(selectedPerson) || birthEvent.date,
      birthPlace: birthEvent.place,
      birthLocation: birthEvent.location,
      deathDate: deathEvent.date,
      deathPlace: deathEvent.place,
      deathLocation: deathEvent.location,
      gender: selectedPerson.data.gender,
      ...getPersonLifeStatusDraft(selectedPerson),
      notes: Array.isArray(notes) ? notes.join("\n") : String(notes || ""),
      images,
      primaryImageId: images.find((image) => image.src === String(selectedPerson.data.avatar || ""))?.id || images[0]?.id || "",
      avatar: String(selectedPerson.data.avatar || images[0]?.src || ""),
    };
    lastQueuedDraftRef.current = JSON.stringify(draft);
    setPersonDraft(draft);
  }, [selectedPersonId, readOnlyDraftKey]);

  function queuePersonSave(draft: PersonDraft) {
    if (!editAllowedRef.current) return;
    if (personDraftValidationError(draft)) return;
    const signature = JSON.stringify(draft);
    if (signature === lastQueuedDraftRef.current) return;
    lastQueuedDraftRef.current = signature;
    personSaveQueueRef.current = personSaveQueueRef.current.then(() => savePerson(draft.personId, draft)).catch(error => {
      console.error("Person changes could not be applied", error);
      showToast("error", "Person changes could not be saved.");
    });
  }

  function flushPersonDraft() {
    if (readOnlyTree || !editAllowedRef.current) return;
    if (personSaveTimerRef.current !== null) {
      window.clearTimeout(personSaveTimerRef.current);
      personSaveTimerRef.current = null;
    }
    const draft = personDraftRef.current;
    if (draft) queuePersonSave(draft);
  }
  flushPersonDraftRef.current = flushPersonDraft;

  useEffect(() => {
    if (!personDraft || personDraft.personId !== selectedPersonId || JSON.stringify(personDraft) === lastQueuedDraftRef.current) return;
    personSaveTimerRef.current = window.setTimeout(() => {
      personSaveTimerRef.current = null;
      queuePersonSave(personDraft);
    }, 600);
    return () => {
      if (personSaveTimerRef.current !== null) window.clearTimeout(personSaveTimerRef.current);
      personSaveTimerRef.current = null;
    };
  }, [personDraft, selectedPersonId]);

  function currentLayoutSettings(nextMainId = mainId, nextMode = layoutMode, nextShowAll = showAllPeople, nextAncestry = ancestryDepth, nextProgeny = progenyDepth): LayoutOptions {
    return {
      main_id: nextMainId,
      show_all_people: nextShowAll,
      layout_mode: nextMode,
      ancestry_depth: nextAncestry,
      progeny_depth: nextProgeny,
      node_separation: nextShowAll ? 212 : 250,
      level_separation: nextShowAll ? 76 : 150,
      fallback_to_fast: nextMode === "fast",
    };
  }

  async function persistVisibleAccountLayout(treeId: string, nextData: Data, root: string): Promise<boolean> {
    const chart = chartRef.current;
    const tree = chart?.store.getTree();
    if (!chart || !tree?.graph_links || tree.main_id !== root || getTopologySignature(tree.data_stash) !== getTopologySignature(nextData)) return false;
    const snapshot = serializeLayoutTree(tree, tree.graph_links, nextData);
    if (!isCompatibleLayoutTree(snapshot, nextData)) return false;
    const state = chart.store.state;
    const options = currentLayoutSettings(root, state.layout_mode || layoutMode, state.show_all_people ?? showAllPeople,
      state.ancestry_depth ?? ancestryDepth, state.progeny_depth ?? progenyDepth);
    try {
      const key = await createLayoutCacheKey(`account:${treeId}`, nextData, options);
      await saveCachedLayout(key, snapshot);
      return true;
    } catch (error) {
      console.warn('Could not save visible account positioning', error);
      showToast('warning', 'Die Positionen sind sichtbar, konnten aber nicht dauerhaft gespeichert werden.');
      return false;
    }
  }

  function applyDataWithoutRelayout(nextData: Data): boolean {
    const chart = chartRef.current;
    const tree = chart?.store.getTree();
    if (!chart || !tree) return false;

    chart.updateData(nextData);
    const chartData = chart.store.getData();
    const peopleById = new Map(chartData.map((person) => [person.id, person]));
    for (const node of tree.data) {
      const updatedPerson = peopleById.get(node.data.id);
      if (updatedPerson) node.data = updatedPerson;
    }
    tree.data_stash = chartData;
    chart.applyComputedTree(tree, { initial: false, tree_position: "inherit" });
    renderedLayoutInputRef.current=stableSerializeLayoutInput(getLayoutCacheDataInput(chartData,{show_all_people:true}));
    setData(chartData);
    return true;
  }

  function requestAndRenderLayout(
    nextData: Data,
    nextMainId: string,
    nextMode = layoutMode,
    nextShowAll = showAllPeople,
    nextAncestry = ancestryDepth,
    nextProgeny = progenyDepth,
    position: "fit" | "main_to_middle" | "inherit" = "inherit",
    gedcomFile?: File,
    redrawBefore?: Data,
    deferRender = false,
    onImportChoiceRequired?: (choice: ImportChoiceResponse) => void,
    cacheResult = true,
  ): Promise<Data | null> {
    const request = performLayoutRequest(nextData, nextMainId, nextMode, nextShowAll, nextAncestry, nextProgeny, position, gedcomFile, redrawBefore, deferRender, onImportChoiceRequired, cacheResult);
    latestLayoutRequestRef.current = request;
    return request;
  }

  async function performLayoutRequest(
    nextData: Data,
    nextMainId: string,
    nextMode = layoutMode,
    nextShowAll = showAllPeople,
    nextAncestry = ancestryDepth,
    nextProgeny = progenyDepth,
    position: "fit" | "main_to_middle" | "inherit" = "inherit",
    gedcomFile?: File,
    redrawBefore?: Data,
    deferRender = false,
    onImportChoiceRequired?: (choice: ImportChoiceResponse) => void,
    cacheResult = true,
  ): Promise<Data | null> {
    const chart = chartRef.current;
    if (!chart || (nextData.length === 0 && !gedcomFile)) return null;
    const requestSequence = ++layoutRequestSequenceRef.current;
    lastLayoutResponseRef.current = null;
    activeLayoutAbortRef.current?.abort();
    const abortController = new AbortController();
    activeLayoutAbortRef.current = abortController;
    pendingLayoutDataRef.current = nextData;
    let safeMainId = nextData.some(person => person.id === nextMainId) ? nextMainId : getInitialMainId(nextData);
    const options = currentLayoutSettings(safeMainId, nextMode, nextShowAll, nextAncestry, nextProgeny);
    const existingTree=chart.store.getTree();
    const sameGraph=nextShowAll&&existingTree?.show_all_people&&existingTree.main_id===safeMainId
      &&renderedSettingsKeyRef.current===`${nextMode}:${nextShowAll}:${nextAncestry}:${nextProgeny}`
      &&renderedLayoutInputRef.current===stableSerializeLayoutInput(getLayoutCacheDataInput(nextData,options));
    const crossingLimit=sameGraph?existingTree.debug_crossings?.length:undefined;
    chart.setCardXSpacing(options.node_separation).setCardYSpacing(options.level_separation)
      .setAncestryDepth(nextAncestry).setProgenyDepth(nextProgeny)
      .setShowAllPeople(nextShowAll).setLayoutMode(nextMode);
    let result;
    try {
      result = await calculateLayoutRemotely({
        data: gedcomFile ? undefined : nextData,
        reuse: Boolean(liveTreeId) && !bypassSharedLayoutRef.current,
        gedcomFile,
        importLimits: onImportChoiceRequired ? IMPORT_LAYOUT_LIMITS : undefined,
        previous: redrawBefore && nextShowAll && existingTree?.show_all_people && existingTree.graph_links
          ? { data: redrawBefore, tree: serializeLayoutTree(existingTree, existingTree.graph_links, redrawBefore) }
          : undefined,
        options: {...options,...(crossingLimit===undefined || liveTreeId ? {} : {max_crossings:crossingLimit})},
        signal: abortController.signal,
      });
    } catch (layoutError) {
      if (requestSequence !== layoutRequestSequenceRef.current || abortController.signal.aborted) return null;
      if (pendingLayoutDataRef.current === nextData) pendingLayoutDataRef.current = null;
      throw layoutError;
    } finally {
      if (activeLayoutAbortRef.current === abortController) activeLayoutAbortRef.current = null;
    }
    if (requestSequence !== layoutRequestSequenceRef.current) return null;
    if ("choiceRequired" in result) {
      if (pendingLayoutDataRef.current === nextData) pendingLayoutDataRef.current = null;
      onImportChoiceRequired?.(result);
      return null;
    }
    if (gedcomFile) safeMainId = result.tree.main_id;
    if (!result.data.length || !result.tree.nodes.length || !result.tree.nodes.some(node => node.personId === safeMainId)) {
      if (pendingLayoutDataRef.current === nextData) pendingLayoutDataRef.current = null;
      throw new Error("The layout service returned an empty family graph");
    }
    lastLayoutResponseRef.current = result;
    if (deferRender) {
      if (pendingLayoutDataRef.current === nextData) pendingLayoutDataRef.current = null;
      return result.data;
    }
    const computedTree = hydrateLayoutTree(result.tree, result.data);
    const redrawScope = redrawBefore && nextShowAll
      ? determineRedrawScope(redrawBefore, result.data, chart.store.getTree() || null, computedTree)
      : null;
    chart.updateData(result.data).updateMainId(safeMainId).applyComputedTree(computedTree, {
      initial: false,
      tree_position: position,
      // A topology edit moves cards and routes together. Interpolating their
      // shapes independently can temporarily paint a card over a relation.
      ...(redrawBefore && getTopologySignature(redrawBefore) !== getTopologySignature(result.data)
        ? { transition_time: 0 } : {}),
      ...(redrawScope ? { redraw_person_ids: [...redrawScope.personIds] } : {}),
    });
    if (redrawScope) console.debug("Family graph redraw scope", { tier: redrawScope.tier, people: redrawScope.changedPersonCount });
    remoteMainIdRef.current = safeMainId;
    remoteSettingsKeyRef.current = `${nextMode}:${nextShowAll}:${nextAncestry}:${nextProgeny}`;
    setData(result.data);
    renderedTopologySignatureRef.current = getTopologySignature(result.data);
    renderedSettingsKeyRef.current=`${nextMode}:${nextShowAll}:${nextAncestry}:${nextProgeny}`;
    renderedLayoutInputRef.current=stableSerializeLayoutInput(getLayoutCacheDataInput(result.data,{show_all_people:true}));
    if (mainId !== safeMainId) setMainId(safeMainId);
    if (pendingLayoutDataRef.current === nextData) pendingLayoutDataRef.current = null;
    const treeKey = activeTreeStorage === "account" && accountTreeId ? `account:${accountTreeId}` : "guest:current";
    const layoutCacheData = nextData.length ? nextData : result.data;
    const layoutCacheOptions = safeMainId === options.main_id ? options : { ...options, main_id: safeMainId };
    if (cacheResult && !readOnlyTreeRef.current) void Promise.all([
      createLayoutCacheKey(treeKey, layoutCacheData, layoutCacheOptions).then((key) => saveCachedLayout(key, result.tree, { backend: false })),
      createLayoutCacheKey(treeKey, result.data, layoutCacheOptions).then((key) => { if (!readOnlyTreeRef.current) return saveCachedLayout(key, result.tree); }),
    ])
      .catch((cacheError) => {
        console.warn("Could not save layout", cacheError);
        if (treeKey.startsWith('account:') && !readOnlyTreeRef.current) showToast('warning', 'Die Positionen sind sichtbar, konnten aber nicht dauerhaft gespeichert werden.');
      });
    return result.data;
  }

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => {
      const cards = chartContainerRef.current?.querySelectorAll<HTMLElement>(".card[data-id]");
      cards?.forEach((card) => {
        card.classList.toggle("card-selected", card.dataset.id === selectedPersonId);
        card.classList.toggle("card-main", card.dataset.id === mainId);
      });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [data, mainId, selectedPersonId, showAllPeople]);

  useEffect(() => {
    if (!chartContainerRef.current || loading) return;

    if (chartRef.current) return;

    const chart = createChart(chartContainerRef.current, data, { layoutAuthority: "backend" })
      .setRelationshipTypes(relationshipTypesRef.current)
      .setTransitionTime(1000)
      .setCardXSpacing(showAllPeople ? 212 : 250)
      .setCardYSpacing(showAllPeople ? 76 : 150)
      .setAncestryDepth(ancestryDepth)
      .setProgenyDepth(progenyDepth)
      .setShowSiblingsOfMain(true)
      .setShowAllPeople(showAllPeople)
      .setLayoutMode(layoutMode);

    const card = chart.setCardHtml();
    cardRef.current = card;
    card.setCardDisplay([(person: Datum) => getDisplayName(person)]).setCardDim(showAllPeople
      ? { w: 164, h: 54, img_w: 44, img_h: 44, img_x: 5, img_y: 0, text_x: 56, text_y: 12 }
      : { h: 70 });
    card.setOnCardClick((event: Event, treePerson: TreeDatum) => {
      if ((event.target as Element | null)?.closest('.collaboration-card-presence')) return;
      if (treePerson.data.to_add) return;
      flushPersonDraftRef.current();
      const nextSelectedPersonId = treePerson.data.id === selectedPersonIdRef.current ? null : treePerson.data.id;
      chartContainerRef.current?.querySelectorAll<HTMLElement>(".card-selected").forEach((selectedCard) => selectedCard.classList.remove("card-selected"));
      if (nextSelectedPersonId) {
        (event.target as Element | null)?.closest<HTMLElement>(".card")?.classList.add("card-selected");
      }
      selectedPersonIdRef.current = nextSelectedPersonId;
      setSelectedPersonId(nextSelectedPersonId);
      chart.setSelectedPersonId(nextSelectedPersonId);
    });
    const initialMainId = mainId || getInitialMainId(data);
    chart.updateMainId(initialMainId);
    chartRef.current = chart;
    // Route F3's own edit/toolbar-triggered store recalculations through the
    // same server authority used by the page controls below. This prevents
    // lesser-used chart interactions from falling back to browser-side layout.
    chart.store.updateTree = (props) => {
      const liveState = chart.store.state;
      const liveData = chart.store.getData();
      const liveMainId = chart.store.getMainId();
      const liveMode = liveState.layout_mode || layoutMode;
      const liveShowAll = liveState.show_all_people ?? showAllPeople;
      const liveAncestry = liveState.ancestry_depth ?? ancestryDepth;
      const liveProgeny = liveState.progeny_depth ?? progenyDepth;
      const liveTopologySignature = getTopologySignature(liveData);
      if (liveTopologySignature === renderedTopologySignatureRef.current) {
        const currentTree = chart.store.getTree();
        if (currentTree) {
          currentTree.data_stash = liveData;
          chart.applyComputedTree(currentTree, { initial: false, tree_position: props?.tree_position || "inherit" });
          setData(liveData);
          void persistTree(liveData, liveMainId).catch((saveError) => {
            console.error("Person-only edit could not be saved", saveError);
            showToast("warning", "Changes are visible, but could not be saved.");
          });
        }
        return;
      }
      startGraphUpdate(false);
      void waitForGraphPaint().then(async () => {
        try {
          const laidOut = await requestAndRenderLayout(liveData, liveMainId, liveMode, liveShowAll, liveAncestry, liveProgeny, props?.tree_position || "inherit");
          if (laidOut) await persistTree(laidOut, liveMainId);
        } catch (layoutError) {
          console.error("F3 edit layout request failed", layoutError);
          showToast("error", "We couldn't update the family graph. Your previous view is still available.");
        } finally { finishGraphUpdate(); }
      });
    };
    remoteMainIdRef.current = initialMainId;
    remoteSettingsKeyRef.current = `${layoutMode}:${showAllPeople}:${ancestryDepth}:${progenyDepth}`;
    const cleanup = () => {
      if (chartRef.current === chart) chartRef.current = null;
      chartContainerRef.current?.replaceChildren();
    };
    if (data.length === 0) return cleanup;
    startGraphUpdate(false);
    void waitForGraphPaint().then(async () => {
      let cachedGraphShown = false;
      try {
        const importFile = defaultGedcomRef.current || undefined;
        const options = currentLayoutSettings(initialMainId, layoutMode, showAllPeople, ancestryDepth, progenyDepth);
        const treeKey = activeTreeStorage === "account" && accountTreeId ? `account:${accountTreeId}` : "guest:current";
        const cacheKey = await createLayoutCacheKey(treeKey, data, options);
        let cached: LayoutTreeDto | null = null;
        try { cached = await loadCachedLayout(cacheKey); }
        catch (cacheError) { console.warn("Session layout cache unavailable; calculating normally", cacheError); }
        let hasCachedLayout = false;
        if (isCompatibleLayoutTree(cached, data) && cached.nodes.length && cached.nodes.some((node) => node.personId === initialMainId)) {
          const cachedTree = hydrateLayoutTree(cached, data);
          chart.updateData(data).updateMainId(initialMainId).applyComputedTree(cachedTree, { initial: true, tree_position: showAllPeople ? "fit" : "main_to_middle" });
          renderedTopologySignatureRef.current=getTopologySignature(data);
          renderedSettingsKeyRef.current=`${layoutMode}:${showAllPeople}:${ancestryDepth}:${progenyDepth}`;
          renderedLayoutInputRef.current=stableSerializeLayoutInput(getLayoutCacheDataInput(data,{show_all_people:true}));
          hasCachedLayout = true;
          cachedGraphShown = true;
          finishGraphUpdate();
          // A persisted account layout remains authoritative until the tree or
          // view changes, or the user explicitly requests a force refresh.
          if (treeKey.startsWith('account:')) return;
        }
        const laidOut = await requestAndRenderLayout(data, initialMainId, layoutMode, showAllPeople, ancestryDepth, progenyDepth,
          hasCachedLayout ? "inherit" : showAllPeople ? "fit" : "main_to_middle", importFile, undefined, hasCachedLayout);
        const fresh = lastLayoutResponseRef.current;
        if (hasCachedLayout && laidOut && fresh && cached && layoutPositionsDiffer(cached, fresh.tree)) {
          setPendingLayoutUpdate({ result: fresh, mainId: initialMainId, cacheKey });
        } else if (hasCachedLayout && fresh && !readOnlyTreeRef.current) {
          void Promise.all([
            saveCachedLayout(cacheKey, fresh.tree, { backend: false }),
            createLayoutCacheKey(treeKey, fresh.data, options).then((key) => { if (!readOnlyTreeRef.current) return saveCachedLayout(key, fresh.tree); }),
          ]).catch((cacheError) => console.warn("Could not refresh session layout cache", cacheError));
        }
        defaultGedcomRef.current = null;
      } catch (layoutError) {
        console.error("Initial family layout request failed", layoutError);
        showToast("error", "We couldn't arrange this family tree. Please try again.");
      } finally {
        if (!cachedGraphShown) finishGraphUpdate();
      }
    });

    return cleanup;
  // Keep the chart instance alive when importing a different-sized tree; the
  // layout response updates its data and computed tree without remounting it.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chartLifecycleKey]);

  useEffect(() => {
    selectedPersonIdRef.current = selectedPersonId;
    chartRef.current?.setSelectedPersonId(selectedPersonId);
  }, [selectedPersonId]);

  useEffect(() => {
    chartRef.current?.setRelationshipTypes(relationshipTypes);
  }, [relationshipTypes]);

  const openedStatisticsTargetRef = useRef<{ location: typeof editorLocation; key: string } | null>(null);
  useEffect(() => {
    const personId = editorTarget.personId;
    if (!personId || loading || graphUpdating || !chartRef.current) return;
    const currentTreeId = activeTreeStorage === 'account' ? accountTreeId : 'guest:current';
    if (editorTarget.treeId && editorTarget.treeId !== currentTreeId) return;
    const targetKey = JSON.stringify([currentTreeId, personId]);
    if ((openedStatisticsTargetRef.current?.key === targetKey && openedStatisticsTargetRef.current.location === editorLocation) || !data.some(person => person.id === personId)) return;
    const visible = chartRef.current.store.getTree()?.data.some(node => node.data.id === personId);
    if (!visible) {
      if (mainId !== personId) setMainId(personId);
      return;
    }
    const frame = window.requestAnimationFrame(() => {
      flushPersonDraftRef.current();
      setPersonEditorTab('details');
      setSelectedPersonId(personId);
      chartRef.current?.centerPerson(personId, 500);
      openedStatisticsTargetRef.current = { location: editorLocation, key: targetKey };
    });
    return () => window.cancelAnimationFrame(frame);
  }, [editorTarget.personId, editorTarget.treeId, editorLocation, loading, graphUpdating, activeTreeStorage, accountTreeId, data, mainId]);

  useEffect(() => {
    // Focusing the visually-hidden checkbox can scroll the fixed-height page
    // itself, shifting the chart out of view. Keep the viewport anchored while
    // changing this display-only setting.
    chartContainerRef.current
      ?.closest<HTMLElement>(".family-tree-page")
      ?.scrollTo({ top: 0, left: 0, behavior: "auto" });
  }, [showLayoutDebug]);

  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;

    // The settings panel lives above the chart in the same fixed-height main
    // element. Focusing the bottom filter can make the browser scroll that
    // main element even though it intentionally has hidden overflow. That
    // moves the complete chart out of the viewport after a mode switch.
    const page = chartContainerRef.current?.closest<HTMLElement>(".family-tree-page");
    page?.scrollTo({ top: 0, left: 0, behavior: "auto" });

    cardRef.current?.setCardDim(showAllPeople
      ? { w: 164, h: 54, img_w: 44, img_h: 44, img_x: 5, img_y: 0, text_x: 56, text_y: 12 }
      : { w: 220, h: 70, img_w: 60, img_h: 60, img_x: 5, img_y: 0, text_x: 75, text_y: 15 });
    const settingsKey = `${layoutMode}:${showAllPeople}:${ancestryDepth}:${progenyDepth}`;
    if (settingsKey === remoteSettingsKeyRef.current) return;
    remoteSettingsKeyRef.current = settingsKey;
    const switchSequence = ++settingsSwitchSequenceRef.current;
    // A previous mode's calculation must never apply after a newer toggle,
    // particularly when the newer mode is served directly from cache.
    layoutRequestSequenceRef.current += 1;
    activeLayoutAbortRef.current?.abort();
    activeLayoutAbortRef.current = null;
    chart.setCardXSpacing(showAllPeople ? 212 : 250).setCardYSpacing(showAllPeople ? 76 : 150).setAncestryDepth(ancestryDepth).setProgenyDepth(progenyDepth).setShowSiblingsOfMain(true).setShowAllPeople(showAllPeople).setLayoutMode(layoutMode);
    startGraphUpdate(false);
    void waitForGraphPaint().then(async () => {
      let cachedGraphShown = false;
      try {
        const nextData = pendingLayoutDataRef.current || data;
        const options = currentLayoutSettings(mainId, layoutMode, showAllPeople, ancestryDepth, progenyDepth);
        const treeKey = activeTreeStorage === "account" && accountTreeId ? `account:${accountTreeId}` : "guest:current";
        const cacheKey = await createLayoutCacheKey(treeKey, nextData, options);
        let cached: LayoutTreeDto | null = null;
        try { cached = await loadCachedLayout(cacheKey); }
        catch (cacheError) { console.warn("Session layout cache unavailable; calculating normally", cacheError); }
        if (switchSequence !== settingsSwitchSequenceRef.current) return;

        if (isCompatibleLayoutTree(cached, nextData) && cached.nodes.some((node) => node.personId === mainId)) {
          chart.updateData(nextData).updateMainId(mainId).applyComputedTree(hydrateLayoutTree(cached, nextData), {
            initial: false,
            transition_time: 0,
            // The hydrated root coordinates come from this exact cache entry.
            // Center that cached root instead of fitting the whole tree, which
            // can leave the root far from its expected viewport position.
            tree_position: "main_to_middle",
          });
          renderedTopologySignatureRef.current=getTopologySignature(nextData);
          renderedSettingsKeyRef.current=settingsKey;
          renderedLayoutInputRef.current=stableSerializeLayoutInput(getLayoutCacheDataInput(nextData,{show_all_people:true}));
          cachedGraphShown = true;
          finishGraphUpdate();

          // This cache entry is keyed by the exact tree data and layout settings.
          // Re-running the same expensive layout immediately after showing it
          // defeats the purpose of the cache and makes view toggles feel slow.
          // Explicit force-refresh and initial page-load revalidation remain
          // available for cases where a fresh calculation is required.
          return;
        }

        const laidOut = await requestAndRenderLayout(nextData, mainId, layoutMode, showAllPeople, ancestryDepth, progenyDepth,
          cachedGraphShown ? "inherit" : showAllPeople ? "fit" : "main_to_middle", undefined, undefined, cachedGraphShown);
        const fresh = lastLayoutResponseRef.current;
        if (cachedGraphShown && cached && laidOut && fresh && layoutPositionsDiffer(cached, fresh.tree)) {
          setPendingLayoutUpdate({ result: fresh, mainId, cacheKey });
        } else if (cachedGraphShown && fresh && !readOnlyTreeRef.current) {
          void Promise.all([
            saveCachedLayout(cacheKey, fresh.tree, { backend: false }),
            createLayoutCacheKey(treeKey, fresh.data, options).then((key) => { if (!readOnlyTreeRef.current) return saveCachedLayout(key, fresh.tree); }),
          ]).catch((cacheError) => console.warn("Could not refresh session layout cache", cacheError));
        }
      }
      catch (layoutError) {
        if (switchSequence !== settingsSwitchSequenceRef.current) return;
        console.error("Family view layout request failed", layoutError);
        showToast("error", "We couldn't update this family view. Your current view is still available.");
      } finally {
        if (switchSequence === settingsSwitchSequenceRef.current) {
          page?.scrollTo({ top: 0, left: 0, behavior: "auto" });
          if (!cachedGraphShown) finishGraphUpdate();
        }
      }
    });
  }, [ancestryDepth, progenyDepth, showAllPeople, layoutMode]);

  useEffect(() => {
    const chart = chartRef.current;
    if (!chart || data.length === 0 || chart.store.getData() === data) return;

    chart.updateData(data);
  }, [data]);

  useEffect(() => {
    if (!chartRef.current || !mainId) return;
    if (mainId === remoteMainIdRef.current) return;
    // During a GEDCOM import the chart still has the previous tree's root ID
    // while the imported data is being laid out. Do not launch a second,
    // stale-root request against that pending tree; it would abort the import.
    if (pendingLayoutDataRef.current && !pendingLayoutDataRef.current.some(person => person.id === mainId)) return;
    startGraphUpdate(false);
    void waitForGraphPaint().then(async () => {
      try { await requestAndRenderLayout(pendingLayoutDataRef.current || data, mainId, layoutMode, showAllPeople, ancestryDepth, progenyDepth, "inherit"); }
      catch (layoutError) {
        console.error("Root-person layout request failed", layoutError);
        showToast("error", "We couldn't reposition the family tree. Your current view is still available.");
      } finally { finishGraphUpdate(); }
    });
  }, [mainId]);

  const filteredPeople = useMemo(() => {
    const normalizedSearch = search.trim().toLowerCase();
    if (!normalizedSearch) return data;
    return data.filter((person) => getDisplayName(person).toLowerCase().includes(normalizedSearch));
  }, [data, search]);

  function locateRootPerson() {
    const chart = chartRef.current;
    if (locatingRoot || !chart || !mainId) return;
    setLocatingRoot(true);
    chart.centerPerson(mainId, 500);
    if (locateRootTimerRef.current !== null) window.clearTimeout(locateRootTimerRef.current);
    locateRootTimerRef.current = window.setTimeout(() => {
      locateRootTimerRef.current = null;
      setLocatingRoot(false);
    }, 550);
  }

  function selectRandomPerson() {
    if (data.length === 0) return;
    setMainId(data[Math.floor(Math.random() * data.length)].id);
  }

  async function updateChartDataIncrementally(updatedData: Data, loadingAlreadyStarted = false): Promise<boolean> {
    if (getTopologySignature(updatedData) === renderedTopologySignatureRef.current) {
      if (!applyDataWithoutRelayout(updatedData)) return false;
      return true;
    }
    if (!loadingAlreadyStarted) startGraphUpdate();
    await waitForGraphPaint();
    let result = false;
    try {
      let request = requestAndRenderLayout(updatedData, mainId, layoutMode, showAllPeople, ancestryDepth, progenyDepth, "inherit", undefined, data);
      let laidOut = await request;
      // A setting/root change may intentionally replace this request. Follow
      // the newest queued calculation if it is laying out the same mutation.
      for (let attempt = 0; !laidOut && attempt < 8; attempt++) {
        await waitForGraphPaint();
        const latestRequest = latestLayoutRequestRef.current;
        if (!latestRequest || latestRequest === request) break;
        request = latestRequest;
        laidOut = await request;
      }
      if (!laidOut || getTopologySignature(laidOut) !== getTopologySignature(updatedData)) {
        throw new Error("The family layout could not be completed");
      }
      result = true;
    } catch (updateError: unknown) {
      console.error("Family graph update failed", updateError);
    } finally {
      finishGraphUpdate();
    }
    await waitForGraphAnimation();
    showToast(result ? "success" : "error", result ? "Family graph updated" : "We couldn't apply that change. Your previous view is still available.");
    return result;
  }

  function openCreatePerson() {
    flushPersonDraft();
    const selected = dataRef.current.find(person => person.id === selectedPersonId);
    setCreationContext(selected ? { id: selected.id, name: getDisplayName(selected) } : null);
    setCreatePersonOpen(true);
  }

  async function addPerson(draft: PersonDraft, connection?: NewPersonConnection) {
    if (creatingPersonRef.current) return;
    creatingPersonRef.current = true;
    let before = dataRef.current;
    const previousMainId = mainId;
    let layoutApplied = false;
    try {
      flushPersonDraft();
      await personSaveQueueRef.current;
      before = dataRef.current;
      const { person, data: nextData } = addManualPerson(before, draft, connection);
      const nextMainId = before.length ? mainId : person.id;
      startGraphUpdate(false);
      const laidOut = await requestAndRenderLayout(nextData, nextMainId, layoutMode, true, 30, 30, "fit", undefined, before);
      if (!laidOut) throw new Error("The family graph is still updating. Please try again.");
      layoutApplied = true;
      if ((!session.data?.user || activeTreeStorage === "guest") && !guestDataSaved && before.length) {
        await saveGuestTree(before, previousMainId);
      }
      await persistTree(laidOut, nextMainId, undefined, false, "create_person");
      dataRef.current = laidOut;
      setShowAllPeople(true);
      setAncestryDepth(30);
      setProgenyDepth(30);
      setPersonEditorTab("details");
      setSelectedPersonId(person.id);
      setCreatePersonOpen(false);
      showToast("success", "Person added");
    } catch (error) {
      if (layoutApplied && before.length) {
        await requestAndRenderLayout(before, previousMainId, layoutMode, showAllPeople, ancestryDepth, progenyDepth, "fit");
      } else if (layoutApplied) {
        setData([]);
        setMainId("");
        setChartResetVersion(version => version + 1);
      }
      throw error;
    } finally {
      creatingPersonRef.current = false;
      finishGraphUpdate();
    }
  }

  async function savePerson(personId: string, draft: PersonDraft) {
    if (!editAllowedRef.current) return;
    const originalPerson = dataRef.current.find(person => person.id === personId);
    if ((!session.data?.user || activeTreeStorage === "guest") && !guestDataSaved) {
      await saveGuestTree(dataRef.current, mainId);
    }
    const updatedData = normalizeChartData(dataRef.current.map(person => person.id === personId ? applyPersonDraft(person, draft) : person));
    if (!await updateChartDataIncrementally(updatedData)) return;
    dataRef.current = updatedData;
    try {
      await persistTree(updatedData, mainId, undefined, false, "update_person");
    } catch (saveError: unknown) {
      // Different collaborators may save different people in the same revision.
      // Retry only if this person's stored record is still exactly our baseline.
      if (accountTreeId && originalPerson && saveError instanceof Error && /changed/i.test(saveError.message)) {
        try {
          const latest = await getAccountTree(accountTreeId);
          if (!latest || latest.role === 'viewer') throw saveError;
          const fresh = parseGedflowJson(latest.data);
          const currentPerson = fresh.find(person => person.id === personId);
          const record = (person: Datum) => JSON.stringify(createGedflowJson([person]).people[0]);
          if (!currentPerson || record(currentPerson) !== record(originalPerson)) throw saveError;
          const merged = normalizeChartData(fresh.map(person => person.id === personId ? applyPersonDraft(person, draft) : person));
          await persistTree(merged, mainId, undefined, false, 'update_person');
          dataRef.current = merged;
          if (getTopologySignature(merged) === renderedTopologySignatureRef.current) applyDataWithoutRelayout(merged);
          else await requestAndRenderLayout(merged, mainId);
          return;
        } catch { /* Preserve the local draft and report the conflict below. */ }
      }
      console.error("Person changes could not be saved", saveError);
      showToast("warning", "Changes are visible, but could not be saved.");
    }
  }

  function displayEmptyTree() {
    layoutRequestSequenceRef.current += 1;
    settingsSwitchSequenceRef.current += 1;
    activeLayoutAbortRef.current?.abort();
    activeLayoutAbortRef.current = null;
    pendingLayoutDataRef.current = null;
    lastLayoutResponseRef.current = null;
    renderedTopologySignatureRef.current = "";
    renderedLayoutInputRef.current = "";
    remoteMainIdRef.current = "";
    remoteSettingsKeyRef.current = `${layoutMode}:${showAllPeople}:${ancestryDepth}:${progenyDepth}`;
    setPendingLayoutUpdate(null);
    dataRef.current = [];
    setData([]);
    setMainId("");
    setSearch("");
    setChartResetVersion(version => version + 1);
  }

  async function deleteSelectedPerson() {
    if (!personToDelete || deletingPersonRef.current) return;
    deletingPersonRef.current = true;
    setPersonDeleteBusy(true);
    let saved = false;
    try {
      flushPersonDraft();
      await personSaveQueueRef.current;
      const before = dataRef.current;
      const removed = removePersonFromTree(before, personToDelete.id, mainId);
      startGraphUpdate(false);
      let prepared: LayoutResponse | null = null;
      if (removed.data.length) {
        const laidOut = await requestAndRenderLayout(removed.data, removed.mainId, layoutMode, true, 30, 30,
          "fit", undefined, before, true);
        prepared = lastLayoutResponseRef.current;
        if (!laidOut || !prepared) throw new Error("The family graph is still updating. Please try again.");
      }
      let savedAccountTreeId: string | undefined;
      if (session.data?.user && activeTreeStorage !== "guest" && !accountTreeId) {
        // Preserve a baseline so deleting from an unsaved sample is undoable too.
        const created = await createAccountTree(getManualTreeTitle(before, mainId), before, relationshipTypesRef.current, researchRef.current);
        savedAccountTreeId = created.id;
        await updateAccountTree(created.id, removed.data, undefined, "delete_person");
        setAccountTreeId(created.id);
        setActiveTreeStorage("account");
        window.localStorage.setItem("gedflow-active-tree-id", created.id);
        setHistoryVersion(version => version + 1);
      } else {
        if ((!session.data?.user || activeTreeStorage === "guest") && !guestDataSaved) await saveGuestTree(before, mainId);
        const persisted = await persistTree(removed.data, removed.mainId, undefined, false, "delete_person");
        if (persisted.storage === 'account') savedAccountTreeId = persisted.treeId;
      }
      replaceResearch(pruneResearchPeople(researchRef.current, removed.data.map(person => person.id)));
      saved = true;
      if (personSaveTimerRef.current !== null) window.clearTimeout(personSaveTimerRef.current);
      personSaveTimerRef.current = null;
      personDraftRef.current = null;
      setPersonDraft(null);
      setSelectedPersonId(null);
      setPendingLayoutUpdate(null);
      setPersonToDelete(null);
      if (!removed.data.length) displayEmptyTree();
      else if (prepared && chartRef.current) {
        chartRef.current.updateData(removed.data).updateMainId(removed.mainId)
          .applyComputedTree(hydrateLayoutTree(prepared.tree, removed.data), { initial: false, tree_position: "fit", transition_time: 0 });
        dataRef.current = removed.data;
        setData(removed.data);
        setMainId(removed.mainId);
        setShowAllPeople(true);
        setAncestryDepth(30);
        setProgenyDepth(30);
        remoteMainIdRef.current = removed.mainId;
        remoteSettingsKeyRef.current = renderedSettingsKeyRef.current = `${layoutMode}:true:30:30`;
        renderedTopologySignatureRef.current = getTopologySignature(removed.data);
        renderedLayoutInputRef.current = stableSerializeLayoutInput(getLayoutCacheDataInput(removed.data, { show_all_people: true }));
      }
      const positionSaved = !savedAccountTreeId || !removed.data.length || await persistVisibleAccountLayout(savedAccountTreeId, removed.data, removed.mainId);
      showToast(positionSaved ? 'success' : 'warning', positionSaved ? 'Person deleted. You can undo this in version history.' : 'Person deleted, but the new positioning could not be saved permanently.');
    } catch (error) {
      console.error("Person could not be deleted", error);
      showToast("error", saved ? "The person was deleted, but the graph could not be displayed. Reload the page." : "The person could not be deleted. Your tree is unchanged.");
    } finally {
      deletingPersonRef.current = false;
      setPersonDeleteBusy(false);
      finishGraphUpdate(true);
    }
  }

  async function saveRelationshipData(change: RelationshipEditorChange) {
    if (readOnlyTree || !editAllowedRef.current) throw new Error('This person is not available for editing.');
    flushPersonDraft();
    const operation = personSaveQueueRef.current.then(async () => {
      const updatedData = 'removeConnection' in change
        ? removeRelationshipConnection(dataRef.current, change.removeConnection.relationshipId, change.removeConnection.personId, change.removeConnection.relatedPersonId)
        : saveRelationship(dataRef.current, change.draft);
      if (!await updateChartDataIncrementally(updatedData)) throw new Error('The relationship layout could not be completed. Your previous graph remains available.');
      await persistTree(updatedData, mainId);
    });
    personSaveQueueRef.current = operation.catch(() => {});
    await operation;
    showToast('success', 'Relationship saved');
  }

  async function applyImportedData(importedData: Data, nextMainId: string, nextLayoutMode: LayoutMode, fileName: string, gedcomFile?: File, savedLayout?: LayoutTreeDto, savedHistory?: TreeHistoryArchive, importedTypes: RelationshipTypeDefinition[] = [], importedResearch = emptyResearchData(), documentTitle?: string) {
    const previousData = data;
    const previousMainId = mainId;
    let keepImportChoiceOpen = false;
    let layoutApplied = false;
    startGraphUpdate();
    remoteMainIdRef.current = nextMainId;
    remoteSettingsKeyRef.current = `${nextLayoutMode}:${showAllPeople}:${ancestryDepth}:${progenyDepth}`;
    try {
      setLayoutMode(nextLayoutMode);
      setSearch("");
      await waitForGraphPaint();
      let choiceRequired = false;
      let laidOutData: Data | null;
      let layoutSaveFailed = false;
      if (savedLayout) {
        const chart = chartRef.current;
        if (!chart) throw new Error("The family chart is not ready to restore the saved layout.");
        chart.updateData(importedData).updateMainId(savedLayout.main_id)
          .applyComputedTree(hydrateLayoutTree(savedLayout, importedData), { initial: false, tree_position: "fit" });
        laidOutData = importedData;
        setData(importedData);
        setMainId(savedLayout.main_id);
        remoteMainIdRef.current = savedLayout.main_id;
        remoteSettingsKeyRef.current = `${nextLayoutMode}:${showAllPeople}:${ancestryDepth}:${progenyDepth}`;
        renderedTopologySignatureRef.current = getTopologySignature(importedData);
        renderedSettingsKeyRef.current = remoteSettingsKeyRef.current;
        renderedLayoutInputRef.current = stableSerializeLayoutInput(getLayoutCacheDataInput(importedData, { show_all_people: showAllPeople }));
      } else {
        laidOutData = await requestAndRenderLayout(
          importedData, nextMainId, nextLayoutMode, showAllPeople, ancestryDepth, progenyDepth, "fit", gedcomFile, undefined, false,
          choice => {
            choiceRequired = true;
            setPendingImport({
              data: choice.data,
              mainId: choice.mainId,
              people: choice.people,
              maxPartners: choice.maxPartners,
              maxConnections: choice.maxConnections,
              fileName,
              reason: choice.reason,
              documentTitle,
              savedHistory,
              relationshipTypes: importedTypes,
              research: importedResearch,
            });
          }, false,
        );
      }
      if (choiceRequired) {
        keepImportChoiceOpen = true;
        finishGraphUpdate(true);
        await waitForGraphAnimation();
        return;
      }
      if (!laidOutData) throw new Error("Layout request was superseded");
      const importedLayout = savedLayout || lastLayoutResponseRef.current?.tree;
      layoutApplied = true;
      const resolvedMainId = savedLayout?.main_id || chartRef.current?.store.getMainId() || nextMainId;
      const savedTree = await persistTree(laidOutData, resolvedMainId, getImportedTreeTitle(fileName, documentTitle), Boolean(session.data?.user), 'update_tree', importedTypes, importedResearch);
      replaceRelationshipTypes(importedTypes);
      replaceResearch(importedResearch);
      let historyRestoreFailed = false;
      if (savedHistory && savedTree.storage === "account" && savedTree.treeId) {
        try {
          await importTreeHistoryArchive(savedTree.treeId, savedHistory);
        } catch (historyError) {
          historyRestoreFailed = true;
          console.error("Imported tree history could not be restored", historyError);
        }
      } else if (savedHistory && savedTree.storage === "guest") {
        try {
          await appendGuestHistory(savedHistory.entries.map(entry => ({
            operation: entry.operation,
            createdAt: String(entry.createdAt),
            before: parseGedflowHistorySnapshot(entry.before),
            after: parseGedflowHistorySnapshot(entry.after),
            beforeRelationshipTypes: readRelationshipTypeDefinitions(entry.before && typeof entry.before === 'object' && 'document' in entry.before ? entry.before.document : entry.before),
            afterRelationshipTypes: readRelationshipTypeDefinitions(entry.after && typeof entry.after === 'object' && 'document' in entry.after ? entry.after.document : entry.after),
            beforeResearch: readResearchData(entry.before && typeof entry.before === 'object' && 'document' in entry.before ? entry.before.document : entry.before),
            afterResearch: readResearchData(entry.after && typeof entry.after === 'object' && 'document' in entry.after ? entry.after.document : entry.after),
          })));
        } catch (historyError) {
          historyRestoreFailed = true;
          console.error("Imported guest history could not be restored", historyError);
        }
      }
      if (savedHistory && !historyRestoreFailed) setHistoryVersion(version => version + 1);
      if (importedLayout) {
        const treeKey = savedTree.storage === "account" && savedTree.treeId ? `account:${savedTree.treeId}` : "guest:current";
        try {
          const key = await createLayoutCacheKey(treeKey, laidOutData, currentLayoutSettings(resolvedMainId, nextLayoutMode, showAllPeople, ancestryDepth, progenyDepth));
          await saveCachedLayout(key, importedLayout);
        } catch (error) {
          layoutSaveFailed = savedTree.storage === 'account';
          console.warn('The imported layout could not be saved', error);
        }
      }
      finishGraphUpdate(true);
      await waitForGraphAnimation();
      showToast(historyRestoreFailed || layoutSaveFailed ? "warning" : "success", historyRestoreFailed
        ? `Imported ${laidOutData.length} people, but the included history could not be restored.`
        : layoutSaveFailed ? `Imported ${laidOutData.length} people, but their positioning could not be saved permanently.`
        : `Imported ${laidOutData.length} people`);
    } catch (importError: unknown) {
      setLayoutMode(layoutMode);
      chartRef.current?.setLayoutMode(layoutMode).setShowAllPeople(showAllPeople)
        .setAncestryDepth(ancestryDepth).setProgenyDepth(progenyDepth);
      if (layoutApplied && previousData.length) {
        try { await requestAndRenderLayout(previousData, previousMainId, layoutMode, showAllPeople, ancestryDepth, progenyDepth, "inherit"); }
        catch (rollbackError) { console.error("Family graph rollback after import failed", rollbackError); }
      }
      remoteMainIdRef.current = previousMainId;
      remoteSettingsKeyRef.current = `${layoutMode}:${showAllPeople}:${ancestryDepth}:${progenyDepth}`;
      console.error("Family tree import failed", importError);
      if (nextLayoutMode === "detailed" && importError instanceof Error && importError.message.includes("Observable detailed layout could not solve")) {
        keepImportChoiceOpen = true;
        finishGraphUpdate(true);
        await waitForGraphAnimation();
        setPendingImport({
          data: importedData,
          mainId: nextMainId,
          people: importedData.length,
          maxPartners: Math.max(0, ...importedData.map((person) => person.rels.spouses.length)),
          maxConnections: Math.max(0, ...importedData.map((person) => person.rels.parents.length + person.rels.spouses.length + person.rels.children.length)),
          fileName,
          reason: "detailed-failed",
          documentTitle,
          savedHistory,
          relationshipTypes: importedTypes,
          research: importedResearch,
        });
        return;
      }
      finishGraphUpdate(true);
      await waitForGraphAnimation();
      const message = getImportErrorMessage(importError);
      showToast("error", message);
    } finally {
      if (!keepImportChoiceOpen) setPendingImport(null);
    }
  }

  function chooseImportLayout(nextLayoutMode: LayoutMode) {
    if (!pendingImport) return;
    const importChoice = pendingImport;
    flushSync(() => setPendingImport(null));
    if (importChoice.appendCount !== undefined) {
      void applyAppendedData(importChoice.data, importChoice.mainId, nextLayoutMode, importChoice.fileName, importChoice.appendCount, importChoice.relationshipTypes, importChoice.research);
      return;
    }
    void applyImportedData(importChoice.data, importChoice.mainId, nextLayoutMode, importChoice.fileName, undefined, importChoice.savedLayout, importChoice.savedHistory, importChoice.relationshipTypes, importChoice.research, importChoice.documentTitle);
  }

  async function cancelPendingImport() {
    setPendingImport(null);
    finishGraphUpdate();
    await waitForGraphAnimation();
    showToast("info", "Import canceled");
  }

  async function importFile(file: File | undefined) {
    if (!file) return;
    startGraphUpdate();
    await waitForGraphPaint();
    try {
      if (!/\.(?:gedflow(?:\.json)?|json)$/i.test(file.name)) {
        const gedcomText = await file.text();
        const definitions = readGedcomRelationshipTypeDefinitions(gedcomText);
        const importedResearch = readGedcomResearchData(gedcomText);
        if (!/^0\s+@[^@]+@\s+INDI\b/m.test(gedcomText) && (definitions.length || importedResearch.notes.length || importedResearch.media.length)) {
          await persistTree([], '', getImportedTreeTitle(file.name), Boolean(session.data?.user), 'update_tree', definitions, importedResearch);
          replaceRelationshipTypes(definitions);
          replaceResearch(importedResearch);
          displayEmptyTree();
          finishGraphUpdate(true);
          showToast('success', 'Imported empty tree and its relationship types');
          return;
        }
        await applyImportedData([], "", "detailed", file.name, file, undefined, undefined, definitions, importedResearch);
        return;
      }
      const contents = await file.text();
      const trimmedContents = contents.replace(/^\uFEFF/, "").trim();
      if (/^<!doctype\s+html|^<html[\s>]/i.test(trimmedContents)) {
        throw new Error("The selected file is an HTML page, not a GEDCOM or GedFlow file.");
      }
      let importedData: Data;
      let savedLayout: LayoutTreeDto | undefined;
      let savedHistory: TreeHistoryArchive | undefined;
      let documentTitle: string | undefined;
      let importedTypes: RelationshipTypeDefinition[] = [];
      let importedResearch = emptyResearchData();
      try {
        const parsedFile = JSON.parse(trimmedContents) as unknown;
        importedTypes = readRelationshipTypeDefinitions(parsedFile);
        importedResearch = readResearchData(parsedFile);
        importedData = parseGedflowJson(parsedFile);
        if (parsedFile && typeof parsedFile === "object") {
          const extras = parsedFile as { layout?: unknown; history?: unknown; tree?: { title?: string } };
          documentTitle = extras.tree?.title;
          if (isCompatibleLayoutTree(extras.layout, importedData)) savedLayout = extras.layout;
          if (extras.history !== undefined) savedHistory = normalizeImportedHistory(extras.history, getImportedTreeTitle(file.name, documentTitle));
        }
      } catch (jsonError: unknown) {
        throw new Error("The selected GedFlow file is invalid or uses an unsupported format.", { cause: jsonError });
      }
      if (!Array.isArray(importedData)) {
        throw new Error("The selected file does not contain any people");
      }
      if (!importedData.length) {
        await persistTree([], '', getImportedTreeTitle(file.name, documentTitle), Boolean(session.data?.user), 'update_tree', importedTypes, importedResearch);
        replaceRelationshipTypes(importedTypes);
        replaceResearch(importedResearch);
        displayEmptyTree();
        finishGraphUpdate(true);
        showToast('success', 'Imported empty tree and its relationship types');
        return;
      }
      const importStats = getImportLayoutStats(importedData);
      const needsChoice = exceedsImportLayoutLimits(importStats, IMPORT_LAYOUT_LIMITS);
      const nextMainId = savedLayout?.main_id || getInitialMainId(importedData);
      if (needsChoice && !savedLayout) {
        setPendingImport({ data: importedData, mainId: nextMainId, ...importStats, fileName: file.name, reason: "threshold", savedHistory, relationshipTypes: importedTypes, research: importedResearch, documentTitle });
        finishGraphUpdate(true);
        await waitForGraphAnimation();
        return;
      }
      await applyImportedData(importedData, nextMainId, "detailed", file.name, undefined, savedLayout, savedHistory, importedTypes, importedResearch, documentTitle);
    } catch (importError: unknown) {
      console.error("Family tree import failed", importError);
      finishGraphUpdate(true);
      await waitForGraphAnimation();
      const message = getImportErrorMessage(importError);
      showToast("error", message);
    }
  }

  function selectImportFile(file: File) {
    if (graphUpdating || appendingImportRef.current) return;
    if (dataRef.current.length) setImportDestinationFile(file);
    else void importFile(file);
  }

  async function appendImportFile(file: File) {
    if (appendingImportRef.current) return;
    appendingImportRef.current = true;
    startGraphUpdate();
    try {
      flushPersonDraft();
      await personSaveQueueRef.current;
      let imported: Data;
      let importedTypes: RelationshipTypeDefinition[];
      let importedResearch = emptyResearchData();
      if (/\.(?:gedflow(?:\.json)?|json)$/i.test(file.name)) {
        const document = JSON.parse((await file.text()).replace(/^\uFEFF/, ''));
        imported = parseGedflowJson(document);
        importedTypes = readRelationshipTypeDefinitions(document);
        importedResearch = readResearchData(document);
      } else {
        const text = await file.text();
        importedTypes = readGedcomRelationshipTypeDefinitions(text);
        importedResearch = readGedcomResearchData(text);
        // Request the existing backend parsing/threshold step, without laying
        // out the second tree first or duplicating GEDCOM parsing in the UI.
        const parsed = await calculateLayoutRemotely({ gedcomFile: file,
          importLimits: { people: 0, partners: 0, connections: 0 },
          options: currentLayoutSettings('', 'detailed', true, 30, 30) });
        imported = parsed.data;
      }
      const preparedTypes = mergeRelationshipTypeDefinitions(relationshipTypesRef.current, importedTypes, imported);
      const merged = mergeImportedTree(dataRef.current, preparedTypes.data);
      const addedPeople = merged.slice(dataRef.current.length);
      const importedIds = new Map(imported.map((person, index) => [person.id, addedPeople[index]!.id]));
      const remapPeople = (ids: string[]) => ids.map(id => importedIds.get(id)).filter((id): id is string => Boolean(id));
      const combinedResearch = mergeResearchData(researchRef.current, {
        notes: importedResearch.notes.map(note => ({ ...note, personIds: remapPeople(note.personIds) })),
        media: importedResearch.media.map(item => ({ ...item, personIds: remapPeople(item.personIds) })),
      });
      const root = merged.some(p => p.id === mainId) ? mainId : getInitialMainId(merged);
      const stats = getImportLayoutStats(merged);
      if (exceedsImportLayoutLimits(stats, IMPORT_LAYOUT_LIMITS)) {
        setPendingImport({ data: merged, mainId: root, ...stats, fileName: file.name, reason: 'threshold', appendCount: imported.length, relationshipTypes: preparedTypes.definitions, research: combinedResearch });
      } else await applyAppendedData(merged, root, 'detailed', file.name, imported.length, preparedTypes.definitions, combinedResearch);
    } catch (error) {
      console.error('Additional tree import failed', error);
      showToast('error', getImportErrorMessage(error));
    } finally {
      appendingImportRef.current = false;
      finishGraphUpdate(true);
    }
  }

  async function applyAppendedData(merged: Data, root: string, mode: LayoutMode, fileName: string, addedCount: number, definitions = relationshipTypesRef.current, combinedResearch = researchRef.current) {
    startGraphUpdate();
    const previousMode = layoutMode;
    let saved = false;
    try {
      const laidOut = await requestAndRenderLayout(merged, root, mode, true, 30, 30, 'fit', undefined, undefined, true);
      const prepared = lastLayoutResponseRef.current;
      if (!laidOut || !prepared || !chartRef.current) throw new Error('The family graph is still updating. Please try again.');
      // Preserve a baseline for undo when adding to an unsaved guest sample.
      if ((!session.data?.user || activeTreeStorage === 'guest') && !guestDataSaved) await saveGuestTree(dataRef.current, mainId);
      let savedAccountTreeId: string | undefined;
      if (session.data?.user && activeTreeStorage !== 'guest' && !accountTreeId) {
        const created = await createAccountTree(getManualTreeTitle(dataRef.current, mainId), dataRef.current, relationshipTypesRef.current, researchRef.current);
        savedAccountTreeId = created.id;
        await updateAccountTree(created.id, merged, undefined, 'update_tree', definitions, combinedResearch);
        setAccountTreeId(created.id);
        setActiveTreeStorage('account');
        window.localStorage.setItem('gedflow-active-tree-id', created.id);
        setHistoryVersion(version => version + 1);
      } else {
        const persisted = await persistTree(merged, root, undefined, false, 'update_tree', definitions, combinedResearch);
        if (persisted.storage === 'account') savedAccountTreeId = persisted.treeId;
      }
      replaceRelationshipTypes(definitions);
      replaceResearch(combinedResearch);
      saved = true;
      chartRef.current.updateData(merged).updateMainId(root)
        .applyComputedTree(hydrateLayoutTree(prepared.tree, merged), { initial: false, tree_position: 'fit' });
      dataRef.current = merged;
      setData(merged);
      setMainId(root);
      setLayoutMode(mode);
      setShowAllPeople(true);
      setAncestryDepth(30);
      setProgenyDepth(30);
      setSelectedPersonId(null);
      setSearch('');
      setPendingLayoutUpdate(null);
      remoteMainIdRef.current = root;
      renderedSettingsKeyRef.current = remoteSettingsKeyRef.current = `${mode}:true:30:30`;
      renderedTopologySignatureRef.current = getTopologySignature(merged);
      renderedLayoutInputRef.current = stableSerializeLayoutInput(getLayoutCacheDataInput(merged, { show_all_people: true }));
      const positionSaved = !savedAccountTreeId || await persistVisibleAccountLayout(savedAccountTreeId, merged, root);
      showToast(positionSaved ? 'success' : 'warning', positionSaved
        ? `Added ${addedCount} ${addedCount === 1 ? 'person' : 'people'} to this tree. Connect them in Relationships.`
        : `Added ${addedCount} people, but their positioning could not be saved permanently.`);
    } catch (error) {
      chartRef.current?.setLayoutMode(previousMode).setShowAllPeople(showAllPeople)
        .setAncestryDepth(ancestryDepth).setProgenyDepth(progenyDepth);
      if (!saved && mode === 'detailed' && error instanceof Error && error.message.includes('Observable detailed layout could not solve')) {
        setPendingImport({ data: merged, mainId: root, ...getImportLayoutStats(merged), fileName,
          reason: 'detailed-failed', appendCount: addedCount, relationshipTypes: definitions, research: combinedResearch });
      } else {
        console.error('Additional tree import failed', error);
        showToast('error', saved ? 'The tree was saved, but could not be displayed. Reload the page.' : getImportErrorMessage(error));
      }
    } finally { finishGraphUpdate(true); }
  }

  async function exportJson() {
    const request = exportSessionRef.current;
    if (!isCurrentExport(request)) return;
    setExportBusy(true);
    let exportStage: 'history' | 'document' | 'download' = 'history';
    try {
      const tree = chartRef.current?.store.getTree();
      const relationshipTypes = relationshipTypesRef.current, research = researchRef.current;
      const archive = includeExportHistory && !readOnlyTree
        ? (exportArchiveSessionRef.current === request ? exportHistoryArchive : null) || await exportTreeHistoryArchive(request.treeId)
        : undefined;
      if (!isCurrentExport(request)) return;
      exportStage = 'document';
      const blob = new Blob([JSON.stringify(createGedflowJson(data, {
        title: treeTitle,
        relationshipTypes,
        research,
        includeResearch: includeExportResearch,
        ...(includeExportLayout && tree?.graph_links ? { layout: serializeLayoutTree(tree, tree.graph_links, data) } : {}),
        ...(archive ? { history: archive } : {}),
      }), null, 2)], { type: "application/json" });
      exportStage = 'download';
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = "gedflow-family-tree.gedflow.json";
      link.click();
      URL.revokeObjectURL(url);
      closeTreeExport();
    } catch (error) {
      if (!isCurrentExport(request)) return;
      console.error("GedFlow export failed", error);
      showToast("error", exportStage === 'history'
        ? 'Der Versionsverlauf konnte nicht geladen werden. Prüfe die Verbindung und versuche es erneut.'
        : exportStage === 'document'
          ? 'Die Exportdatei konnte nicht erstellt werden. Bitte versuche den Export erneut.'
          : 'Die Exportdatei konnte nicht heruntergeladen werden. Bitte versuche es erneut.');
    } finally {
      if (isCurrentExport(request)) setExportBusy(false);
    }
  }

  function openTreeExport(format: 'gedflow' | 'gedcom') {
    exportSessionRef.current = { scope: exportScopeKey, treeId: exportTreeId, open: true };
    exportArchiveSessionRef.current = null;
    setExportBusy(false);
    setExportHistoryLoading(false);
    setExportFormat(format);
    setIncludeExportResearch(true);
    setIncludeExportLayout(data.length >= 200);
    setIncludeExportHistory(false);
    setExportHistoryArchive(null);
    setExportHistoryError(false);
    setGedflowExportOpen(true);
  }

  function closeTreeExport() {
    exportSessionRef.current = { ...exportSessionRef.current, open: false };
    exportArchiveSessionRef.current = null;
    setGedflowExportOpen(false);
    setExportHistoryArchive(null);
    setExportHistoryLoading(false);
    setExportHistoryError(false);
    setExportBusy(false);
  }

  function exportGedcom() {
    if (!isCurrentExport(exportSessionRef.current)) return;
    const blob = new Blob([createGedcom(data, { relationshipTypes: relationshipTypesRef.current, research: researchRef.current, includeResearch: includeExportResearch })], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "gedflow-family-tree.ged";
    link.click();
    URL.revokeObjectURL(url);
    closeTreeExport();
  }

  async function clearGuestData() {
    await deleteGuestTree();
    replaceRelationshipTypes([]);
    replaceResearch(emptyResearchData());
    layoutRequestSequenceRef.current += 1;
    settingsSwitchSequenceRef.current += 1;
    activeLayoutAbortRef.current?.abort();
    activeLayoutAbortRef.current = null;
    pendingLayoutDataRef.current = null;
    lastLayoutResponseRef.current = null;
    renderedTopologySignatureRef.current = "";
    renderedSettingsKeyRef.current = "";
    renderedLayoutInputRef.current = "";
    setGuestDataSaved(false);
    setActiveTreeStorage(null);
    setData([]);
    setMainId("");
    setSearch("");
    setChartResetVersion((version) => version + 1);
    showToast("info", "Guest data was deleted");
  }

  async function confirmDeleteGuestData() {
    setGuestDataDeleteBusy(true);
    try {
      await clearGuestData();
      setGuestDataConfirmOpen(false);
    } catch (deleteError) {
      console.error("Guest data could not be deleted", deleteError);
      showToast("error", "Guest data could not be deleted");
    } finally {
      setGuestDataDeleteBusy(false);
    }
  }

  return (
    <main className={`family-tree-page${showLayoutDebug ? " layout-debug-enabled" : ""}`}>
      <div ref={chartContainerRef} id="FamilyChart" className={`f3${graphUpdating ? " graph-updating" : ""}${showCardEvents ? " show-card-events" : ""}${dimDeceasedPeople ? " dim-deceased-people" : ""}`} onClick={event => {
        // D3 suppresses clicks following a pan; card and toolbar clicks keep
        // their own selection behavior.
        if (event.defaultPrevented || !selectedPersonIdRef.current || (event.target as Element).closest('.card, .card_cont, button, a, input, select, textarea, [role="button"]')) return;
        flushPersonDraftRef.current();
        selectedPersonIdRef.current = null;
        setSelectedPersonId(null);
        chartRef.current?.setSelectedPersonId(null);
      }} />
      {graphUpdating && <div className={`graph-loading${graphLoaderFading ? " graph-loading-fading" : ""}`} role="status" aria-label="Updating family graph" aria-live="polite"><span key={graphAnimationId} className="graph-loading-compositor" aria-hidden="true" dangerouslySetInnerHTML={{ __html: loadingAnimationSvg }} /></div>}
      {toast && <GedFlowToast kind={toast.kind} message={toast.message} />}
      <div className={`account-launcher add-person-launcher${selectedPersonId ? " editor-open" : ""}`}>
        <button type="button" className="account-trigger add-person-trigger" aria-label="Add person" aria-haspopup="dialog" aria-expanded={createPersonOpen} onClick={openCreatePerson} disabled={loading || graphUpdating || session.isPending || readOnlyTree}>
          <svg className="account-trigger-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" /></svg>
          <span className="add-person-tooltip" aria-hidden="true">Add person</span>
        </button>
      </div>
      {createPersonOpen && <CreatePersonDialog firstPerson={data.length === 0} selectedPerson={creationContext} onCreate={addPerson} onCancel={() => setCreatePersonOpen(false)} renderFields={(draft, setDraft, onImageBusyChange) => <PersonDetailsFields personDraft={draft} setPersonDraft={setDraft} onImageBusyChange={onImageBusyChange} />} />}
      {!loading && data.length === 0 && <section className="tree-empty-state" aria-label="Empty family tree"><h2>{readOnlyTree ? 'No deceased people to display' : 'Start your family tree'}</h2><p>{readOnlyTree ? 'Living people and people with unknown status are hidden in this shared view.' : 'Add your first person or import a family tree.'}</p>{!readOnlyTree && <button type="button" onClick={openCreatePerson} disabled={graphUpdating}>Add person</button>}</section>}
      {importDestinationFile && <ImportDestinationDialog fileName={importDestinationFile.name}
        onCancel={() => setImportDestinationFile(null)} onChoose={mode => {
          const file = importDestinationFile;
          setImportDestinationFile(null);
          if (mode === 'append') void appendImportFile(file);
          else void importFile(file);
        }} />}
      {pendingImport && <div className="layout-choice-backdrop" role="presentation">
        <section className="layout-choice-modal" role="dialog" aria-modal="true" aria-labelledby="layout-choice-title">
          <div className="layout-choice-heading">
            <div>
              <strong id="layout-choice-title">{pendingImport.reason === "detailed-failed" ? "Detailed layout unavailable" : "Choose graph detail"}</strong>
              <small>This import has {pendingImport.people} people{pendingImport.maxPartners > IMPORT_LAYOUT_LIMITS.partners ? ` and people with ${pendingImport.maxPartners} partners` : pendingImport.maxConnections > IMPORT_LAYOUT_LIMITS.connections ? " and highly connected people" : ""}.</small>
            </div>
          </div>
          <p className="layout-choice-copy">{pendingImport.reason === "detailed-failed" ? "The detailed layout could not find a valid ordering for this family tree. Use the fast layout to continue, or cancel the import." : "Detailed layout checks more relationship ordering rules and can take longer. Fast layout is recommended for large or highly connected family trees."}</p>
          <div className="layout-choice-actions">
            <button type="button" className="control-button layout-choice-detailed" onClick={() => chooseImportLayout("detailed")} disabled={pendingImport.reason === "detailed-failed"}>
              <strong>{pendingImport.reason === "detailed-failed" ? "Detailed unavailable" : "Detailed"}</strong>
            </button>
            <button type="button" className="control-button control-button-lime layout-choice-fast" onClick={() => chooseImportLayout("fast")}>
              <strong>{pendingImport.reason === "detailed-failed" ? "Use fast layout" : "Fast"}</strong>
            </button>
          </div>
          <button type="button" className="layout-choice-cancel" onClick={() => void cancelPendingImport()}>Cancel import</button>
        </section>
      </div>}
      {pendingLayoutUpdate && <div className="layout-choice-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) applyPendingLayoutUpdate(); }}>
        <section className="layout-choice-modal" role="dialog" aria-modal="true" aria-labelledby="layout-update-title">
          <div className="layout-choice-heading"><div>
            <strong id="layout-update-title">A new family layout is ready</strong>
            <small>The tree positioning changed. Close this message to apply the updated graph.</small>
          </div></div>
          <p className="layout-choice-copy">Your current graph stays available until you close this message.</p>
          <div className="layout-choice-actions">
            <button type="button" className="control-button control-button-lime" onClick={applyPendingLayoutUpdate}><strong>Close and update graph</strong></button>
          </div>
        </section>
      </div>}

      <div className={`account-launcher${selectedPersonId ? " editor-open" : ""}`}>
          <button type="button" className="account-trigger" aria-label="Account" aria-expanded={accountOpen} aria-controls="account-popup" onClick={() => {
            if (session.data?.user) {
              window.sessionStorage.setItem("gedflow-account-return-to", "/editor");
              void navigate({ to: "/account" });
            } else {
              setAccountOpen((open) => !open);
            }
          }}>
            {session.data?.user ? <AccountAvatar className="account-trigger-avatar" user={session.data.user} size={32} alt="" /> : <svg className="account-trigger-icon account-trigger-user-icon" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="8" r="3.5" fill="none" stroke="currentColor" strokeWidth="1.8" /><path d="M4.5 20c.9-3.2 3.4-5 7.5-5s6.6 1.8 7.5 5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" /></svg>}
          </button>
          {accountOpen && <section ref={accountPopupRef} id="account-popup" className="account-popup" role="dialog" aria-labelledby="account-popup-title">
            <div className="account-popup-heading">
              <div className="account-popup-intro">
                <img className="account-popup-brand" src="/gf_green.svg" alt="" width="24" height="32" />
                <h2 id="account-popup-title">{session.data?.user ? "Your account" : accountMode === "sign-in" ? "Sign in to GedFlow" : "Create your account"}</h2>
                {!session.data?.user && <p>{accountMode === "sign-in" ? "Save and share your family trees." : "Keep your family trees together in one place."}</p>}
              </div>
              <button type="button" className="account-popup-close" onClick={() => { flushSync(() => setAccountOpen(false)); document.querySelector<HTMLButtonElement>('.account-trigger[aria-controls="account-popup"]')?.focus(); }} aria-label="Close account popup"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18" /></svg></button>
            </div>
            {session.data?.user ? (
              <>
                <p className="account-user">{session.data.user.name}<br /><small>{session.data.user.email}</small></p>
                {guestDataSaved && <button type="button" className="full-width-control control-button control-button-lime" onClick={() => void migrateGuestTree()} disabled={accountBusy}>Save guest tree to account</button>}
                <button type="button" className="full-width-control control-button" onClick={() => void authClient.signOut()} disabled={accountBusy}>Sign out</button>
              </>
            ) : (
              <>
              <form className="account-form" onSubmit={(event) => void submitAccount(event)}>
                {accountMode === "sign-up" && <label className="account-auth-field">Name<input value={accountName} onChange={(event) => setAccountName(event.target.value)} autoComplete="name" placeholder="Your name" /></label>}
                {accountMode === "sign-up" && <label className="account-auth-field">Username<input value={accountUsername} onChange={(event) => setAccountUsername(event.target.value)} autoComplete="username" minLength={3} maxLength={30} pattern="[A-Za-z0-9_.]+" required /><small>3?30 letters, numbers, periods, or underscores</small></label>}
                <label className="account-auth-field">{accountMode === "sign-in" ? "Email or username" : "Email"}<input type={accountMode === "sign-in" ? "text" : "email"} value={accountEmail} onChange={(event) => setAccountEmail(event.target.value)} placeholder={accountMode === "sign-in" ? "Email address or username" : "you@example.com"} autoComplete={accountMode === "sign-in" ? "username" : "email"} autoCapitalize="none" spellCheck={false} required /></label>
                <div className="account-auth-field">
                  <div className="account-popup-password-heading"><label htmlFor="account-popup-password">Password</label>{accountMode === 'sign-in' && <a href="/reset-password">Forgot password?</a>}</div>
                  <PasswordInput id="account-popup-password" value={accountPassword} onChange={(event) => setAccountPassword(event.target.value)} autoComplete={accountMode === "sign-in" ? "current-password" : "new-password"} minLength={8} required />
                  {accountMode === "sign-up" && <small>At least 8 characters</small>}
                </div>
                {accountMode === "sign-up" && <label className="account-auth-field">Confirm password<PasswordInput value={accountPasswordConfirmation} onChange={(event) => setAccountPasswordConfirmation(event.target.value)} autoComplete="new-password" minLength={8} required aria-invalid={accountPasswordConfirmation.length > 0 && accountPassword !== accountPasswordConfirmation} /></label>}
                <button type="submit" className="account-popup-submit full-width-control control-button control-button-lime" disabled={accountBusy}>{accountBusy ? "Please wait?" : accountMode === "sign-in" ? "Sign in" : "Create account"}</button>
                {accountMode === 'sign-in' && <PasskeySignIn />}
              </form>
              <div className="account-popup-footer"><span>{accountMode === "sign-in" ? "New to GedFlow?" : "Already have an account?"}</span><button type="button" className="account-mode-toggle" disabled={accountBusy} onClick={() => { setAccountMode(accountMode === "sign-in" ? "sign-up" : "sign-in"); setAccountPasswordConfirmation(""); setAccountMessage(null); }}>{accountMode === "sign-in" ? "Create an account" : "Sign in"}</button></div>
              </>
            )}
            {accountMessage && <p className="account-message" role="status">{accountMessage}</p>}
            {accountMessage?.toLowerCase().includes('verif') && <a className="account-popup-verification" href="/account">Manage email verification</a>}
          </section>}
      </div>

      <section className="gedflow" aria-label="GedFlow controls">
        <Link className="logo" to="/" aria-label="GedFlow home">
          <div><img src="/gf_green.svg" alt="GedFlow Logo" /></div>
          <h1>GedFlow</h1>
        </Link>

        <button
          type="button"
          className={`sidebar-toggle${sidebarOpen ? " is-open" : ""}`}
          aria-label={sidebarOpen ? "Collapse settings panel" : "Expand settings panel"}
          aria-expanded={sidebarOpen}
          aria-controls="settings-sidebar"
          onClick={() => setSidebarOpen((open) => !open)}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d={sidebarOpen ? "m14 5-7 7 7 7" : "m10 5 7 7-7 7"} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>
        </button>

        <aside id="settings-sidebar" className={`sidebar${sidebarOpen ? " open" : ""}`}>
          <div>
            <SettingsTabs active={settingsTab} onChange={setSettingsTab} onOpenResearch={async () => {
              try {
                flushPersonDraft();
                await personSaveQueueRef.current;
                let treeId = activeTreeStorage === 'account' && accountTreeId ? accountTreeId : 'guest:current';
                if (activeTreeStorage !== 'account' && !guestDataSaved) {
                  const result = await persistTree(dataRef.current, mainId);
                  treeId = result.treeId || 'guest:current';
                }
                await navigate({ to: '/research', search: { treeId, view: 'gallery' } });
              } catch (error) {
                showToast('error', 'Der Stammbaum konnte nicht vorbereitet werden.');
                throw error;
              }
            }} />
            {readOnlyTree && <p className="editor-access-notice" role="status">View only: you have viewer access to this tree. Ask its owner for editor access to change people, relationships or custom types.
              {accountTreeId && <> <Link to="/account/trees/$treeId" params={{ treeId: accountTreeId }}>View tree access</Link></>}
            </p>}
            <section className="settings-panel" id="settings-panel-file" role="tabpanel" aria-labelledby="settings-tab-file" hidden={settingsTab !== "file"} tabIndex={0}>
            <div className="tree-control-group settings-import-area">
              <input
                id="gedcom-upload"
                aria-label="Import GEDCOM or GedFlow file"
                type="file"
                accept=".ged,.gedflow,.gedflow.json,.json,application/json"
                onChange={(event) => {
                  const file = event.currentTarget.files?.[0];
                  event.currentTarget.value = "";
                  if (file) selectImportFile(file);
                }}
              />
              <div className="upload">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 16V3m-5 5 5-5 5 5M4 15v6h16v-6" /></svg>
                <strong>Import file</strong>
                <span>Click or Drag &amp; Drop</span>
                <small>.ged / .gedflow.json</small>
              </div>
            </div>

            <div className="settings-file-footer">
            <button type="button" className="control-button" onClick={() => setSettingsTab('graph')}>{readOnlyTree ? 'View relationship types' : 'Manage relationship types'}</button>
            {guestDataSaved && (
              <div role="status">
                <p>Guest data is stored in this browser and expires after inactivity.</p>
                <button type="button" className="full-width-control control-button control-button-danger" onClick={() => setGuestDataConfirmOpen(true)}>
                  Delete guest data
                </button>
              </div>
            )}
            <div className="export-actions" aria-label="Export tree">
              <button type="button" className="control-button export-json-button" onClick={() => openTreeExport('gedflow')}>Export GedFlow</button>
              <button type="button" className="control-button export-gedcom-button" onClick={() => openTreeExport('gedcom')} disabled={data.length === 0 && relationshipTypes.length === 0}>Export GEDCOM</button>
            </div>
            </div>
            </section>

            <section className="settings-panel" id="settings-panel-view" role="tabpanel" aria-labelledby="settings-tab-view" hidden={settingsTab !== "view"} tabIndex={0}>
            <div className="root-person-control">
              <label htmlFor="root-person-search">Root person:</label>
              <input
                className="person-search"
                id="root-person-search"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Search person..."
              />
              <div className="root-person-select-row">
                <div className="person-select-wrap">
                  <SearchableSelect className="person-select" aria-label="Root person" value={mainId} onChange={(event) => setMainId(event.target.value)}>
                    {filteredPeople.map((person) => (
                      <option key={person.id} value={person.id}>{getDisplayName(person)}</option>
                    ))}
                  </SearchableSelect>
                </div>
                <button type="button" className="control-button root-person-locate" onClick={locateRootPerson} disabled={locatingRoot || !mainId} aria-label="Locate root person" title="Locate root person">
                  <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="6.5" fill="none" stroke="currentColor" strokeWidth="1.8" /><path d="M12 2v3M12 19v3M2 12h3M19 12h3" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" /><circle cx="12" cy="12" r="1.5" fill="currentColor" /></svg>
                </button>
              </div>
              <button type="button" className="control-button root-person-random" onClick={selectRandomPerson}>
                Random Person
              </button>
            </div>

            <div className="tree-filter-group" aria-label="Visible generations">
              <span className="tree-filter-heading">Visible generations</span>
              <div className="tree-filter-field">
                <label htmlFor="ancestry-depth">Ancestors</label>
                <small>Above the root person</small>
                <SearchableSelect id="ancestry-depth" value={ancestryDepth} onChange={(event) => setAncestryDepth(Number(event.target.value))}>
                  <option value={1}>1 generation</option><option value={2}>2 generations</option><option value={3}>3 generations</option><option value={5}>5 generations</option><option value={10}>10 generations</option><option value={30}>All available</option>
                </SearchableSelect>
              </div>
              <div className="tree-filter-field">
                <label htmlFor="progeny-depth">Descendants</label>
                <small>Below the root person</small>
                <SearchableSelect id="progeny-depth" value={progenyDepth} onChange={(event) => setProgenyDepth(Number(event.target.value))}>
                  <option value={1}>1 generation</option><option value={2}>2 generations</option><option value={3}>3 generations</option><option value={5}>5 generations</option><option value={10}>10 generations</option><option value={30}>All available</option>
                </SearchableSelect>
              </div>
            </div>

            <label className="tree-filter-check">
              <input className="tree-filter-check-input" type="checkbox" checked={showAllPeople} onChange={(event) => setShowAllPeople(event.target.checked)} />
              <span className="tree-filter-check-switch" aria-hidden="true" />
              <span className="tree-filter-check-content">
                <strong>Show all people</strong>
                <small>Use the shared family layout with one card per imported person.</small>
              </span>
            </label>

            <label className="tree-filter-check">
              <input className="tree-filter-check-input" type="checkbox" checked={showCardEvents} onChange={(event) => setShowCardEvents(event.target.checked)} />
              <span className="tree-filter-check-switch" aria-hidden="true" />
              <span className="tree-filter-check-content">
                <strong>Geburts-/Sterbedaten auf Karten</strong>
                <small>Show birth and death dates and places.</small>
              </span>
            </label>

            <label className="tree-filter-check">
              <input className="tree-filter-check-input" type="checkbox" checked={dimDeceasedPeople} onChange={(event) => setDimDeceasedPeople(event.target.checked)} />
              <span className="tree-filter-check-switch" aria-hidden="true" />
              <span className="tree-filter-check-content">
                <strong>Dim deceased people</strong>
                <small>Reduce opacity for people classified as deceased, including the automatic 130-year rule.</small>
              </span>
            </label>

            <label className="tree-filter-check">
              <input className="tree-filter-check-input" type="checkbox" checked={showLayoutDebug} onChange={(event) => setShowLayoutDebug(event.target.checked)} />
              <span className="tree-filter-check-switch" aria-hidden="true" />
              <span className="tree-filter-check-content">
                <strong>Layout debug</strong>
                <small>Show red and blue markers and the crossing count.</small>
              </span>
            </label>
            <button type="button" className="full-width-control control-button" onClick={() => void forceLayoutRefresh()} disabled={graphUpdating || data.length === 0}>
              Force layout refresh
            </button>
            </section>

            <section className="settings-panel" id="settings-panel-graph" role="tabpanel" aria-labelledby="settings-tab-graph" hidden={settingsTab !== 'graph'} tabIndex={0}>
              <RelationshipTypeSettings definitions={relationshipTypes} data={data} readOnly={readOnlyTree} onChange={saveRelationshipTypes} />
            </section>
            <section className="settings-panel" id="settings-panel-statistics" role="tabpanel" aria-labelledby="settings-tab-statistics" hidden={settingsTab !== 'statistics'} tabIndex={0}>
              <OpenStatisticsLink compact treeId={activeTreeStorage === 'account' && accountTreeId ? accountTreeId : 'guest:current'} />
              {settingsTab === 'statistics' && <TreeStatistics data={data} treeId={activeTreeStorage === 'account' ? accountTreeId || undefined : 'guest:current'} canReadHistory={!readOnlyTree} />}
            </section>
            <section className="settings-panel" id="settings-panel-history" role="tabpanel" aria-labelledby="settings-tab-history" hidden={settingsTab !== "history"} tabIndex={0}>
              {settingsTab === "history" && !readOnlyTree && <TreeHistorySummary treeId={activeTreeStorage === "account" ? accountTreeId : "guest:current"} version={historyVersion} disabled={graphUpdating || loading}
                onOpen={revision => { setHistoryRevision(revision); setHistoryOpen(true); }} />}
            </section>
            {historyOpen && <TreeHistory treeId={activeTreeStorage === "account" && accountTreeId ? accountTreeId : "guest:current"} initialRevision={historyRevision} onClose={() => setHistoryOpen(false)} onApplied={refreshHistoryTree} />}

          </div>
        </aside>
      </section>

      {liveTreeId && <CollaborationPresence container={chartContainerRef.current} presence={collaboration.presence} userId={session.data?.user.id} owner={collaborationRole === 'owner'} treeId={liveTreeId} />}
      {selectedPersonId && personDraft && (
        <aside className="person-editor-panel" aria-label={readOnlyTree ? "Person details" : "Edit person"}>
          <section className="person-editor">
            <div className="person-editor-heading">
              <h3>{personDraft.name || "Edit person"}</h3>
              <button type="button" className="editor-close" onClick={() => { flushPersonDraft(); setSelectedPersonId(null); }} aria-label="Close editor">×</button>
            </div>
            <p className="person-editor-id">ID: {selectedPersonId}</p>
            {readOnlyTree ? <p className="person-view-notice">View only. Your current tree access allows viewing, not editing. The tree owner can grant editor access.</p> : !collaboration.canEditSelected && <p className="collaboration-lock-status" role="status">{selectedEditStatus ? `${selectedEditStatus.name} is editing this person. You can view their information.` : 'Connecting and reserving this person for editing…'}</p>}
            <PersonEditorTabs active={personEditorTab} onChange={setPersonEditorTab} />
            <fieldset className="collaboration-edit-fields" disabled={!readOnlyTree && !collaboration.canEditSelected}>
            <section className="person-editor-tab-panel" id="person-editor-panel-details" role="tabpanel" aria-labelledby="person-editor-tab-details" hidden={personEditorTab !== "details"} tabIndex={0} onBlurCapture={() => flushPersonDraft()}>
            <PersonDetailsFields readOnly={readOnlyTree} personDraft={personDraft} setPersonDraft={update => { if (!readOnlyTree) setPersonDraft(current => current ? typeof update === "function" ? update(current) : update : null); }} />
            </section>
            <section className="person-editor-tab-panel" id="person-editor-panel-relations" role="tabpanel" aria-labelledby="person-editor-tab-relations" hidden={personEditorTab !== "relations"} tabIndex={0}>
              <RelationshipEditor key={selectedPersonId} data={data} personId={selectedPersonId} definitions={relationshipTypes} readOnly={readOnlyTree} onSave={saveRelationshipData} onManageTypes={() => { setSettingsTab('graph'); setSidebarOpen(true); }} />
            </section>
            {!readOnlyTree && <div className="person-delete-actions"><button type="button" className="person-delete-button" disabled={graphUpdating || personDeleteBusy} onClick={() => {
              flushPersonDraft();
              setPersonToDelete({ id: selectedPersonId, name: personDraft.name || "Unnamed person" });
            }}>Delete person</button></div>}
            </fieldset>
          </section>
        </aside>
      )}
      <ConfirmDialog open={Boolean(personToDelete)} title={`Delete "${personToDelete?.name || "this person"}"?`}
        message={<>{"This removes the person, their images, and all their relationships from this tree. Other people remain. "}
          {data.length === 1 ? "The tree will become empty. " : personToDelete?.id === mainId ? "A new root person will be selected. " : ""}
          {"You can undo this in version history."}</>}
        confirmLabel="Delete person" busy={personDeleteBusy} busyLabel="Deleting…"
        onCancel={() => setPersonToDelete(null)} onConfirm={deleteSelectedPerson} />
      <ConfirmDialog
        open={guestDataConfirmOpen}
        title="Delete guest data?"
        message="This permanently deletes the guest tree saved in this browser. This action cannot be undone."
        confirmLabel="Delete guest data"
        cancelLabel="Cancel"
        busy={guestDataDeleteBusy}
        busyLabel="Deleting…"
        onCancel={() => {
          if (!guestDataDeleteBusy) setGuestDataConfirmOpen(false);
        }}
        onConfirm={confirmDeleteGuestData}
      />
      {gedflowExportOpen && createPortal(
        <div className="app-dialog-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !exportBusy) closeTreeExport(); }}>
          <section ref={exportDialogRef} className="app-dialog gedflow-export-dialog" role="dialog" aria-modal="true" aria-labelledby="gedflow-export-title" aria-describedby="gedflow-export-description" onKeyDown={(event) => { if (event.key === "Escape" && !exportBusy) closeTreeExport(); }}>
            <div className="app-dialog-header"><span className="app-dialog-mark" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7"><path d="M4 6h16M4 18h16M6 6v12m12-12v12M6 10h12M6 14h12" /></svg></span>
              <button type="button" className="app-dialog-close" onClick={closeTreeExport} disabled={exportBusy} aria-label="Close dialog">×</button>
            </div>
            <div className="app-dialog-copy"><h2 id="gedflow-export-title">Export {exportFormat === 'gedflow' ? 'GedFlow' : 'GEDCOM'}</h2><p id="gedflow-export-description">Choose which extra tree data to include in the {exportFormat === 'gedflow' ? '.gedflow.json' : '.ged'} file.</p></div>
            <div className="gedflow-export-options">
              <label className="gedflow-export-option"><input type="checkbox" aria-label="Forschungsbereich einschließen" aria-describedby="research-export-help" checked={includeExportResearch} onChange={event => setIncludeExportResearch(event.target.checked)} disabled={exportBusy} />
                <span className="gedflow-export-switch" aria-hidden="true" /><span><strong>Forschungsbereich einschließen</strong><small id="research-export-help">Fotos, Dokumente, Notizen und Quellen aus der Forschung. {exportFormat === 'gedflow' ? 'Gilt auch für den Versionsverlauf.' : 'Als GedFlow-Erweiterung; andere Programme können diese Zusatzdaten ignorieren.'}</small></span>
              </label>
              {exportFormat === 'gedflow' && <>
              <label className="gedflow-export-option"><input type="checkbox" checked={includeExportLayout} onChange={(event) => setIncludeExportLayout(event.target.checked)} disabled={exportBusy || !chartRef.current?.store.getTree()?.graph_links} />
                <span className="gedflow-export-switch" aria-hidden="true" /><span><strong>Save positioning</strong><small>{chartRef.current?.store.getTree()?.graph_links ? `Keep the current layout, including connection paths. Adds about ${formatExportBytes(exportSizeSummary?.layout?.bytes || 0)} (+${exportSizeSummary?.layout?.percent || 0}%).` : "Positioning is not available until the tree layout is ready."}{data.length >= 200 ? " Enabled by default for trees with 200 or more people." : ""}</small></span>
              </label>
              <label className="gedflow-export-option"><input type="checkbox" checked={includeExportHistory} onChange={(event) => { const checked = event.target.checked; setIncludeExportHistory(checked); if (checked) void loadExportHistory(); }} disabled={exportBusy || readOnlyTree} />
                <span className="gedflow-export-switch" aria-hidden="true" /><span><strong>Save version history</strong><small>Include the available revisions and their before/after tree snapshots. Reused images and other large content are saved once. {exportHistoryLoading ? "Calculating size…" : exportHistoryError ? "Could not load version history; try toggling again." : exportSizeSummary?.history ? `Adds about ${formatExportBytes(exportSizeSummary.history.bytes)} (+${exportSizeSummary.history.percent}%).` : "Size is calculated when enabled."}</small></span>
              </label>
              </>}
            </div>
            {exportSizeSummary && <p className="gedflow-export-size">{includeExportHistory && exportHistoryLoading ? "Calculating export size…" : <>Estimated file size: <strong>{formatExportBytes(exportSizeSummary.selectedBytes)}</strong></>}</p>}
            <div className="app-dialog-actions"><button type="button" className="app-dialog-cancel" onClick={closeTreeExport} disabled={exportBusy}>Cancel</button>
              <button type="button" className="app-dialog-confirm" onClick={() => { if (exportFormat === 'gedflow') void exportJson(); else exportGedcom(); }} disabled={exportBusy || (exportFormat === 'gedflow' && exportHistoryLoading) || (data.length === 0 && relationshipTypes.length === 0)}>{exportBusy ? "Preparing…" : "Export file"}</button></div>
          </section>
        </div>, document.body,
      )}
    </main>
  );
}
