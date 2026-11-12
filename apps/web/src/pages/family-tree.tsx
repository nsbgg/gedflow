import { useEffect, useMemo, useRef, useState, type FormEvent, type MouseEvent } from "react";
import { flushSync } from "react-dom";
import { useNavigate } from "@tanstack/react-router";
import * as L from "leaflet";
import "leaflet/dist/leaflet.css";
import type { Chart } from "../core/chart";
import { authClient } from "../auth/client";
import { calculateLayoutRemotely } from "../auth/layout-socket";
import { createLayoutCacheKey, loadCachedLayout, saveCachedLayout, getLayoutCacheDataInput, stableSerializeLayoutInput } from "../auth/layout-cache-api";
import { AccountAvatar } from "../components/account-avatar";
import { createAccountTree, getAccountTree, updateAccountTree } from "../auth/tree-api";
import createChart from "../core/chart";
import type { Data, Datum } from "../types/data";
import type { TreeDatum } from "../types/treeData";
import { hydrateLayoutTree, type LayoutOptions } from "../layout/layout-protocol";
import type { LayoutTreeDto, LayoutResponse } from "../layout/layout-protocol";
import { layoutPositionsDiffer } from "../layout/layout-difference";
import { getTopologySignature } from "../layout/topology-signature";
import { determineRedrawScope } from "../layout/incremental-redraw";
import { deleteGuestTree, loadGuestTree, saveGuestTree, touchGuestTree } from "../storage/guest-tree";
import { parseGedcom } from "../utils/gedcom";
import { getDisplayName, normalizeChartData, reconcileRemovedParentFamilyMetadata } from "../utils/chart-data";
import { getChartLifecycleKey } from "../utils/chart-lifecycle";
import { createGedflowJson, parseGedflowJson } from "../utils/gedflow-json";
import { createGedcom } from "../utils/gedcom-export";
import "../styles/family-chart.css";
import loadingAnimationSvg from "../../public/gf_path_fb.svg?raw";
import "../../style.css";

type FamilyTreePageProps = {
  sourceUrl?: string;
};

const DEFAULT_SOURCE_URL = "/Simpsons+Cartoon+Family+Tree.ged";

function getImportLayoutLimit(name: string, fallback: number) {
  const value = Number(import.meta.env[name]);
  return Number.isFinite(value) && value >= 0 ? value : fallback;
}

const IMPORT_LAYOUT_LIMITS = {
  people: getImportLayoutLimit("VITE_IMPORT_LAYOUT_MAX_PEOPLE", 600),
  partners: getImportLayoutLimit("VITE_IMPORT_LAYOUT_MAX_PARTNERS", 3),
  connections: getImportLayoutLimit("VITE_IMPORT_LAYOUT_MAX_CONNECTIONS", 20),
};

function parseGedcomInWorker(contents: string): Promise<Data> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL("../workers/gedcom-parser.worker.ts", import.meta.url), { type: "module" });
    const cleanup = () => worker.terminate();
    worker.onmessage = (event: MessageEvent<{ type?: string; data?: Data; message?: string }>) => {
      cleanup();
      if (event.data.type === "success" && event.data.data) resolve(event.data.data);
      else reject(new Error(event.data.message || "GEDCOM parsing failed"));
    };
    worker.onerror = () => {
      cleanup();
      reject(new Error("GEDCOM parsing failed"));
    };
    worker.postMessage({ type: "parse", contents });
  });
}

type PersonDraft = {
  name: string;
  birthday: string;
  birthPlace: string;
  birthLocation: LocationDraft;
  deathDate: string;
  deathPlace: string;
  deathLocation: LocationDraft;
  gender: "M" | "F" | "U";
  notes: string;
  images: PersonImage[];
  primaryImageId: string;
  avatar: string;
};

type PersonImage = {
  id: string;
  src: string;
  name: string;
};

type LocationDraft = {
  latitude: number | null;
  longitude: number | null;
};

type RelationType = "spouse" | "parent" | "child";
type RelationshipDetail = {
  personId: string;
  type: RelationType;
  startDate?: string;
  endDate?: string;
};

type ToastKind = "success" | "error" | "info" | "warning";
type Toast = { kind: ToastKind; message: string };
type LayoutMode = "detailed" | "fast";
type ImportLayoutChoice = {
  data: Data;
  mainId: string;
  people: number;
  maxPartners: number;
  maxConnections: number;
  gedcomFile?: File;
  reason?: "threshold" | "detailed-failed";
};

function getInitialMainId(data: Data) {
  const peopleWithParents = new Set(data.flatMap((person) => person.rels.parents || []));
  return data.find((person) => !peopleWithParents.has(person.id))?.id || data[0]?.id || "";
}

function getBirthDate(person: Datum) {
  if (person.data.birthday) return String(person.data.birthday);
  const birthEvent = Array.isArray(person.data.events)
    ? person.data.events.find((event: unknown) => Boolean(event && typeof event === "object" && "type" in event && event.type === "BIRT")) as { date?: string } | undefined
    : undefined;
  return birthEvent?.date || "";
}

function getPersonEvent(person: Datum, type: string) {
  const event = Array.isArray(person.data.events)
    ? person.data.events.find((value: unknown): value is { type?: string; date?: string; place?: string; location?: unknown } => Boolean(value && typeof value === "object" && (value as { type?: unknown }).type === type))
    : undefined;
  const location = event?.location && typeof event.location === "object" ? event.location as { latitude?: unknown; longitude?: unknown } : undefined;
  return {
    date: String(event?.date || ""),
    place: String(event?.place || ""),
    location: { latitude: typeof location?.latitude === "number" ? location.latitude : null, longitude: typeof location?.longitude === "number" ? location.longitude : null },
  };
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
      const response = await fetch(`https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&q=${encodeURIComponent(query.trim())}`);
      if (!response.ok) throw new Error("Address search failed");
      const results = await response.json() as Array<{ lat: string; lon: string; display_name: string }>;
      const result = results[0];
      if (!result) throw new Error("No location found");
      onChange({ latitude: Number(result.lat), longitude: Number(result.lon) });
      setQuery(result.display_name);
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
    {mapOpen && <div className="location-modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.currentTarget === event.target) setMapOpen(false); }}>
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
    </div>}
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

  useEffect(() => {
    if (!mapOpen || !mapElementRef.current || mapRef.current) return;
    const center: L.LatLngExpression = value.latitude !== null && value.longitude !== null ? [value.latitude, value.longitude] : [51.1657, 10.4515];
    const map = L.map(mapElementRef.current, { zoomControl: true }).setView(center, value.latitude !== null ? 10 : 4);
    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19, attribution: "© OpenStreetMap contributors" }).addTo(map);
    map.on("click", (event) => onChange({ latitude: Number(event.latlng.lat.toFixed(6)), longitude: Number(event.latlng.lng.toFixed(6)) }));
    mapRef.current = map;
    window.setTimeout(() => map.invalidateSize(), 0);
    return () => { map.remove(); mapRef.current = null; markerRef.current = null; };
  }, [mapOpen]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || value.latitude === null || value.longitude === null) { markerRef.current?.remove(); markerRef.current = null; return; }
    const position: L.LatLngExpression = [value.latitude, value.longitude];
    if (!markerRef.current) markerRef.current = L.marker(position).addTo(map);
    else markerRef.current.setLatLng(position);
  }, [value]);

  async function searchAddress() {
    if (!query.trim()) return;
    setSearching(true); setSearchError("");
    try {
      const response = await fetch(`https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&q=${encodeURIComponent(query.trim())}`);
      if (!response.ok) throw new Error("Address search failed");
      const results = await response.json() as Array<{ lat: string; lon: string; display_name: string; address?: { city?: string; town?: string; village?: string; municipality?: string; state?: string; country?: string } }>;
      const result = results[0];
      if (!result) throw new Error("No location found");
      const location = { latitude: Number(result.lat), longitude: Number(result.lon) };
      const address = result.address || {};
      const readablePlace = [address.city || address.town || address.village || address.municipality, address.state, address.country].filter(Boolean).join(", ") || result.display_name;
      onChange(location); onTextChange(readablePlace); setQuery(result.display_name); mapRef.current?.setView([location.latitude, location.longitude], 15);
    } catch (error: unknown) { setSearchError(error instanceof Error ? error.message : "Address search failed"); }
    finally { setSearching(false); }
  }

  return <div className="location-picker">
    <div className="location-input-row"><input value={text} onChange={(event) => onTextChange(event.target.value)} placeholder="City, region, country" aria-label="Place" /><button type="button" className="location-open-button" onClick={() => setMapOpen(true)} aria-label="Open map location picker">Map</button></div>
    {mapOpen && <div className="location-modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.currentTarget === event.target) setMapOpen(false); }}>
      <section className="location-modal" role="dialog" aria-modal="true" aria-label="Choose location">
        <div className="location-modal-heading"><div><strong>Choose location</strong><small>Search an address or click the map</small></div><button type="button" className="location-modal-close" onClick={() => setMapOpen(false)} aria-label="Close location picker">×</button></div>
        <div className="location-search-row"><input value={query} onChange={(event) => setQuery(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); void searchAddress(); } }} placeholder="Search an address" aria-label="Search an address" /><button type="button" className="location-search-button" onClick={() => void searchAddress()} disabled={searching}>{searching ? "…" : "Search"}</button></div>
        <div ref={mapElementRef} className="location-map" role="application" aria-label="Choose location on map" />
        {value.latitude !== null && value.longitude !== null && <div className="location-coordinates">{value.latitude}, {value.longitude}</div>}
        {searchError && <small className="location-error">{searchError}</small>}
        <a className="location-attribution" href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">© OpenStreetMap contributors</a>
        <button type="button" className="location-confirm-button" onClick={() => setMapOpen(false)}>Use this location</button>
      </section>
    </div>}
  </div>;
}

export default function FamilyTreePage({ sourceUrl = DEFAULT_SOURCE_URL }: FamilyTreePageProps) {
  const chartContainerRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<Chart | null>(null);
  const cardRef = useRef<any>(null);
  const navigate = useNavigate();
  const [data, setData] = useState<Data>([]);
  const chartLifecycleKey = getChartLifecycleKey(data.length);
  const [mainId, setMainId] = useState("");
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedPersonId, setSelectedPersonId] = useState<string | null>(null);
  const selectedPersonIdRef = useRef<string | null>(null);
  const [personDraft, setPersonDraft] = useState<PersonDraft | null>(null);
  const [relationType, setRelationType] = useState<RelationType>("spouse");
  const [relationPersonId, setRelationPersonId] = useState("");
  const [relationStartDate, setRelationStartDate] = useState("");
  const [relationEndDate, setRelationEndDate] = useState("");
  const [ancestryDepth, setAncestryDepth] = useState(30);
  const [progenyDepth, setProgenyDepth] = useState(30);
  const [showAllPeople, setShowAllPeople] = useState(true);
  const [showLayoutDebug, setShowLayoutDebug] = useState(false);
  const [layoutMode, setLayoutMode] = useState<LayoutMode>("detailed");
  const [pendingImport, setPendingImport] = useState<ImportLayoutChoice | null>(null);
  const [locatingRoot, setLocatingRoot] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [guestDataSaved, setGuestDataSaved] = useState(false);
  const [guestStorageAvailable, setGuestStorageAvailable] = useState(true);
  const [accountTreeId, setAccountTreeId] = useState<string | null>(() => typeof window === "undefined" ? null : window.localStorage.getItem("gedflow-active-tree-id"));
  const [activeTreeStorage, setActiveTreeStorage] = useState<"guest" | "account" | null>(() => typeof window === "undefined" ? null : window.localStorage.getItem("gedflow-active-tree-id") ? "account" : null);
  const session = authClient.useSession();
  const [accountEmail, setAccountEmail] = useState("");
  const [accountPassword, setAccountPassword] = useState("");
  const [accountName, setAccountName] = useState("");
  const [accountBusy, setAccountBusy] = useState(false);
  const [accountMode, setAccountMode] = useState<"sign-in" | "sign-up">("sign-in");
  const [accountMessage, setAccountMessage] = useState<string | null>(null);
  const [accountOpen, setAccountOpen] = useState(false);
  const [graphUpdating, setGraphUpdating] = useState(false);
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
    void Promise.all([
      saveCachedLayout(pending.cacheKey, pending.result.tree, { backend: false }),
      createLayoutCacheKey(pending.cacheKey.treeKey, pending.result.data, currentLayoutSettings(pending.mainId, layoutMode, showAllPeople, ancestryDepth, progenyDepth))
        .then((key) => saveCachedLayout(key, pending.result.tree)),
    ]).catch((cacheError) => console.warn("Could not save accepted background layout", cacheError));
    setPendingLayoutUpdate(null);
  }

  async function forceLayoutRefresh() {
    if (!data.length || !mainId) return;
    startGraphUpdate(false);
    await waitForGraphPaint();
    try {
      await requestAndRenderLayout(data, mainId, layoutMode, showAllPeople, ancestryDepth, progenyDepth, "inherit");
    } catch (layoutError) {
      console.error("Forced layout refresh failed", layoutError);
      showToast("error", "The layout could not be refreshed");
    } finally { finishGraphUpdate(); }
  }

  useEffect(() => {
    if (!pendingLayoutUpdate) return;
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === "Escape") applyPendingLayoutUpdate(); };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [pendingLayoutUpdate]);

  async function submitAccount(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setAccountBusy(true);
    setAccountMessage(null);
    try {
      const result = accountMode === "sign-in"
        ? await authClient.signIn.email({ email: accountEmail, password: accountPassword })
        : await authClient.signUp.email({ name: accountName.trim() || accountEmail.split("@")[0] || "GedFlow user", email: accountEmail, password: accountPassword });
      if (result.error) throw new Error(result.error.message || "Authentication failed");
      setAccountPassword("");
      setAccountMessage(accountMode === "sign-in" ? "Signed in." : "Account created.");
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
      const created = await createAccountTree("Imported family tree", data);
      setAccountTreeId(created.id);
      setActiveTreeStorage("account");
      window.localStorage.setItem("gedflow-active-tree-id", created.id);
      await deleteGuestTree();
      setGuestDataSaved(false);
      setAccountMessage("Guest tree saved to your account.");
      showToast("success", "Guest tree saved to your account");
    } catch (migrationError: unknown) {
      console.error("Guest tree migration failed", migrationError);
      setAccountMessage("Your guest tree could not be saved yet. Please try again.");
      showToast("error", "Guest tree could not be saved");
    } finally {
      setAccountBusy(false);
    }
  }

  async function persistTree(nextData: Data, nextMainId: string, title = "Imported family tree", createNewAccountTree = false) {
    if (session.data?.user && (createNewAccountTree || activeTreeStorage !== "guest")) {
      if (accountTreeId && !createNewAccountTree) {
        const result = await updateAccountTree(accountTreeId, nextData);
        if (!result.updated) throw new Error("The account tree could not be updated");
      } else {
        const created = await createAccountTree(title, nextData);
        setAccountTreeId(created.id);
        setActiveTreeStorage("account");
        window.localStorage.setItem("gedflow-active-tree-id", created.id);
      }
      return;
    }
    try {
      await saveGuestTree(nextData, nextMainId);
    } catch (storageError) {
      setGuestStorageAvailable(false);
      throw storageError;
    }
    setActiveTreeStorage("guest");
    setGuestDataSaved(true);
    setGuestStorageAvailable(true);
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

  function finishGraphUpdate() {
    graphUpdateStartedRef.current = false;
    graphUpdateDoneRef.current = true;
    graphUpdateFinishedAtRef.current = document.querySelector<SVGSVGElement>(".graph-loading-compositor svg")?.getCurrentTime() ?? null;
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
      // Wait for authentication before loading a selected account tree. Loading
      // the sample first can leave its in-flight layout on a freshly opened tab.
      if (accountTreeId && session.isPending) return;
      if (session.data?.user && accountTreeId) {
        try {
          const accountTree = await getAccountTree(accountTreeId);
          if (accountTree?.data) {
            const normalizedData = parseGedflowJson(accountTree.data);
            if (cancelled) return;
            setData(normalizedData);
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
          if (!cancelled) setError("We couldn't load your saved family tree. Please try again.");
        }
      }

      const guestTree = await loadGuestTree();
      if (cancelled) return;
      if (guestTree) {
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
        if (sourceUrl.toLowerCase().endsWith(".ged")) {
          const gedcomText = await response.text();
          defaultGedcomRef.current = new File([gedcomText], sourceUrl.split("/").pop() || "family-tree.ged", { type: "text/plain" });
          loadedData = normalizeChartData(parseGedcom(gedcomText));
        } else loadedData = normalizeChartData(await response.json());
        if (!cancelled) {
          setData(loadedData);
          setMainId(getInitialMainId(loadedData));
          setActiveTreeStorage(null);
        }
      } catch (loadError: unknown) {
        console.error("Family tree load failed", loadError);
        if (!cancelled) setError("We couldn't load the family tree. Please try again.");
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

    const markActivity = () => {
      void touchGuestTree().catch(() => setGuestStorageAvailable(false));
    };
    const checkExpiry = () => {
      void loadGuestTree().then((record) => {
        if (!record) {
          setGuestDataSaved(false);
          setActiveTreeStorage(null);
          setData([]);
          setMainId("");
          setError("Guest data expired and was deleted after inactivity.");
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
    setPersonDraft({
      name: getDisplayName(selectedPerson),
      birthday: getBirthDate(selectedPerson) || birthEvent.date,
      birthPlace: birthEvent.place,
      birthLocation: birthEvent.location,
      deathDate: deathEvent.date,
      deathPlace: deathEvent.place,
      deathLocation: deathEvent.location,
      gender: selectedPerson.data.gender,
      notes: Array.isArray(notes) ? notes.join("\n") : String(notes || ""),
      images,
      primaryImageId: images.find((image) => image.src === String(selectedPerson.data.avatar || ""))?.id || images[0]?.id || "",
      avatar: String(selectedPerson.data.avatar || images[0]?.src || ""),
    });
  }, [data, selectedPersonId]);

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
  ): Promise<Data | null> {
    const request = performLayoutRequest(nextData, nextMainId, nextMode, nextShowAll, nextAncestry, nextProgeny, position, gedcomFile, redrawBefore, deferRender);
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
  ): Promise<Data | null> {
    const chart = chartRef.current;
    if (!chart || nextData.length === 0) return null;
    const requestSequence = ++layoutRequestSequenceRef.current;
    lastLayoutResponseRef.current = null;
    activeLayoutAbortRef.current?.abort();
    const abortController = new AbortController();
    activeLayoutAbortRef.current = abortController;
    pendingLayoutDataRef.current = nextData;
    const safeMainId = nextData.some(person => person.id === nextMainId) ? nextMainId : getInitialMainId(nextData);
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
        gedcomFile,
        options: {...options,...(crossingLimit===undefined?{}:{max_crossings:crossingLimit})},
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
    void Promise.all([
      createLayoutCacheKey(treeKey, nextData, options).then((key) => saveCachedLayout(key, result.tree, { backend: false })),
      createLayoutCacheKey(treeKey, result.data, options).then((key) => saveCachedLayout(key, result.tree)),
    ])
      .catch((cacheError) => console.warn("Could not save session layout cache", cacheError));
    return result.data;
  }

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => {
      const cards = chartContainerRef.current?.querySelectorAll<HTMLElement>(".card[data-id]");
      cards?.forEach((card) => card.classList.toggle("card-selected", card.dataset.id === selectedPersonId));
    });
    return () => window.cancelAnimationFrame(frame);
  }, [data, selectedPersonId, showAllPeople]);

  useEffect(() => {
    if (!selectedPersonId || !relationPersonId) return;
    const selectedPerson = data.find((person) => person.id === selectedPersonId);
    const relationship = Array.isArray(selectedPerson?.data.relationships)
      ? selectedPerson.data.relationships.find((value: unknown): value is RelationshipDetail => Boolean(value && typeof value === "object" && "personId" in value && value.personId === relationPersonId && "type" in value))
      : undefined;

    const inferredType: RelationType | undefined = selectedPerson?.rels.spouses.includes(relationPersonId)
      ? "spouse"
      : selectedPerson?.rels.parents.includes(relationPersonId)
        ? "parent"
        : selectedPerson?.rels.children.includes(relationPersonId)
          ? "child"
          : undefined;

    if (relationship || inferredType) {
      setRelationType(relationship?.type || inferredType!);
      setRelationStartDate(relationship?.startDate || "");
      setRelationEndDate(relationship?.endDate || "");
    } else {
      setRelationStartDate("");
      setRelationEndDate("");
    }
  }, [data, relationPersonId, selectedPersonId]);

  useEffect(() => {
    if (!chartContainerRef.current || chartLifecycleKey === "empty") return;

    if (chartRef.current) return;

    const chart = createChart(chartContainerRef.current, data, { layoutAuthority: "backend" })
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
      if (treePerson.data.to_add) return;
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
          void persistTree(liveData, liveMainId).catch((saveError) => console.error("Person-only edit could not be saved", saveError));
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
          setError("We couldn't update the family graph. Your previous view is still available.");
        } finally { finishGraphUpdate(); }
      });
    };
    remoteMainIdRef.current = initialMainId;
    remoteSettingsKeyRef.current = `${layoutMode}:${showAllPeople}:${ancestryDepth}:${progenyDepth}`;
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
        if (cached && cached.nodes.length && cached.nodes.some((node) => node.personId === initialMainId)) {
          const cachedTree = hydrateLayoutTree(cached, data);
          chart.updateData(data).updateMainId(initialMainId).applyComputedTree(cachedTree, { initial: true, tree_position: showAllPeople ? "fit" : "main_to_middle" });
          renderedTopologySignatureRef.current=getTopologySignature(data);
          renderedSettingsKeyRef.current=`${layoutMode}:${showAllPeople}:${ancestryDepth}:${progenyDepth}`;
          renderedLayoutInputRef.current=stableSerializeLayoutInput(getLayoutCacheDataInput(data,{show_all_people:true}));
          hasCachedLayout = true;
          cachedGraphShown = true;
          finishGraphUpdate();
        }
        const laidOut = await requestAndRenderLayout(data, initialMainId, layoutMode, showAllPeople, ancestryDepth, progenyDepth,
          hasCachedLayout ? "inherit" : showAllPeople ? "fit" : "main_to_middle", importFile, undefined, hasCachedLayout);
        const fresh = lastLayoutResponseRef.current;
        if (hasCachedLayout && laidOut && fresh && cached && layoutPositionsDiffer(cached, fresh.tree)) {
          setPendingLayoutUpdate({ result: fresh, mainId: initialMainId, cacheKey });
        } else if (hasCachedLayout && fresh) {
          void Promise.all([
            saveCachedLayout(cacheKey, fresh.tree, { backend: false }),
            createLayoutCacheKey(treeKey, fresh.data, options).then((key) => saveCachedLayout(key, fresh.tree)),
          ]).catch((cacheError) => console.warn("Could not refresh session layout cache", cacheError));
        }
        defaultGedcomRef.current = null;
      } catch (layoutError) {
        console.error("Initial family layout request failed", layoutError);
        setError("We couldn't arrange this family tree. Please try again.");
      } finally {
        if (!cachedGraphShown) finishGraphUpdate();
      }
    });

    return () => {
      if (chartRef.current === chart) chartRef.current = null;
      chartContainerRef.current?.replaceChildren();
    };
  // Keep the chart instance alive when importing a different-sized tree; the
  // layout response updates its data and computed tree without remounting it.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chartLifecycleKey]);

  useEffect(() => {
    selectedPersonIdRef.current = selectedPersonId;
    chartRef.current?.setSelectedPersonId(selectedPersonId);
  }, [selectedPersonId]);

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

        if (cached && cached.nodes.some((node) => node.personId === mainId)) {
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
        } else if (cachedGraphShown && fresh) {
          void Promise.all([
            saveCachedLayout(cacheKey, fresh.tree, { backend: false }),
            createLayoutCacheKey(treeKey, fresh.data, options).then((key) => saveCachedLayout(key, fresh.tree)),
          ]).catch((cacheError) => console.warn("Could not refresh session layout cache", cacheError));
        }
      }
      catch (layoutError) {
        if (switchSequence !== settingsSwitchSequenceRef.current) return;
        console.error("Family view layout request failed", layoutError);
        setError("We couldn't update this family view. Your current view is still available.");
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
        setError("We couldn't reposition the family tree. Your current view is still available.");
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
      setError(null);
      result = true;
    } catch (updateError: unknown) {
      console.error("Family graph update failed", updateError);
      setError("We couldn't apply that relationship change. Your previous view is still available.");
    } finally {
      finishGraphUpdate();
    }
    await waitForGraphAnimation();
    showToast(result ? "success" : "error", result ? "Family graph updated" : "We couldn't apply that change. Your previous view is still available.");
    return result;
  }

  async function savePerson() {
    if (!selectedPersonId || !personDraft) return;
    const updatedData = normalizeChartData(data.map((person) => {
      if (person.id !== selectedPersonId) return person;
      const existingEvents = Array.isArray(person.data.events) ? person.data.events : [];
      const updateEvent = (type: string, date: string, place: string, location: LocationDraft) => {
        const event = existingEvents.find((value: unknown): value is Record<string, unknown> => Boolean(value && typeof value === "object" && (value as Record<string, unknown>).type === type));
        if (event) return existingEvents.map((value) => value === event ? { ...event, date, place, location } : value);
        if (!date && !place && location.latitude === null) return existingEvents;
        return [...existingEvents, { type, date, place, location }];
      };
      const withBirth = updateEvent("BIRT", personDraft.birthday, personDraft.birthPlace, personDraft.birthLocation);
      const events = withBirth === existingEvents ? updateEvent("DEAT", personDraft.deathDate, personDraft.deathPlace, personDraft.deathLocation) : (() => {
        const event = withBirth.find((value: unknown): value is Record<string, unknown> => Boolean(value && typeof value === "object" && (value as Record<string, unknown>).type === "DEAT"));
        if (event) return withBirth.map((value) => value === event ? { ...event, date: personDraft.deathDate, place: personDraft.deathPlace, location: personDraft.deathLocation } : value);
        return personDraft.deathDate || personDraft.deathPlace || personDraft.deathLocation.latitude !== null ? [...withBirth, { type: "DEAT", date: personDraft.deathDate, place: personDraft.deathPlace, location: personDraft.deathLocation }] : withBirth;
      })();
      return {
        ...person,
        data: {
          ...person.data,
          label: personDraft.name,
          name: personDraft.name,
          birthday: personDraft.birthday,
          birthPlace: personDraft.birthPlace,
          birthLocation: personDraft.birthLocation,
          deathDate: personDraft.deathDate,
          deathPlace: personDraft.deathPlace,
          deathLocation: personDraft.deathLocation,
          events,
          gender: personDraft.gender,
          notes: personDraft.notes ? [personDraft.notes] : [],
          images: personDraft.images,
          avatar: personDraft.images.find((image) => image.id === personDraft.primaryImageId)?.src || "",
        },
      };
    }));
    if (!await updateChartDataIncrementally(updatedData)) return;
    setError(null);
    try {
      await persistTree(updatedData, mainId);
      showToast("success", "Person changes saved");
    } catch (saveError: unknown) {
      console.error("Person changes could not be saved", saveError);
      setGuestStorageAvailable(false);
      setError("Your changes are visible, but could not be saved in this browser.");
      showToast("warning", "Changes are visible, but could not be saved.");
    }
  }

  async function selectPersonImages(files: FileList | File[] | undefined) {
    if (!personDraft) return;
    const imageFiles = Array.from(files || []).filter((file) => file.type.startsWith("image/"));
    if (imageFiles.length === 0) return;
    try {
      const newImages = await Promise.all(imageFiles.map(readImage));
      const images = [...personDraft.images, ...newImages];
      setPersonDraft({
        ...personDraft,
        images,
        primaryImageId: personDraft.primaryImageId || newImages[0]?.id || "",
        avatar: personDraft.avatar || newImages[0]?.src || "",
      });
    } catch (imageError: unknown) {
      console.error("Image could not be read", imageError);
      setError("That image could not be added. Please try another image.");
      showToast("error", "That image could not be added.");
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

  async function addRelationship() {
    if (!selectedPersonId || !relationPersonId || selectedPersonId === relationPersonId) return;
    startGraphUpdate();
    await waitForGraphPaint();
    const addUnique = (items: string[], id: string) => items.includes(id) ? items : [...items, id];
    const relationshipFor = (person: Datum, otherPersonId: string): RelationshipDetail[] => Array.isArray(person.data.relationships)
      ? person.data.relationships.filter((value: unknown): value is RelationshipDetail => Boolean(value && typeof value === "object" && "personId" in value && "type" in value))
        .filter((relationship) => !(relationship.personId === otherPersonId && relationship.type === relationType))
      : [];
    const detail = { personId: relationPersonId, type: relationType, startDate: relationStartDate || undefined, endDate: relationEndDate || undefined } satisfies RelationshipDetail;
    const reciprocalType: RelationType = relationType === "parent" ? "child" : relationType === "child" ? "parent" : "spouse";
    const reciprocalDetail = { personId: selectedPersonId, type: reciprocalType, startDate: relationStartDate || undefined, endDate: relationEndDate || undefined } satisfies RelationshipDetail;
    const updatedData = normalizeChartData(data.map((person) => {
      if (person.id === selectedPersonId) {
        return {
          ...person,
          data: { ...person.data, relationships: [...relationshipFor(person, relationPersonId), detail] },
          rels: {
            ...person.rels,
            spouses: relationType === "spouse" ? addUnique(person.rels.spouses, relationPersonId) : person.rels.spouses,
            parents: relationType === "parent" ? addUnique(person.rels.parents, relationPersonId) : person.rels.parents,
            children: relationType === "child" ? addUnique(person.rels.children, relationPersonId) : person.rels.children,
          },
        };
      }
      if (person.id === relationPersonId) {
        return {
          ...person,
          data: { ...person.data, relationships: [...relationshipFor(person, selectedPersonId), reciprocalDetail] },
          rels: {
            ...person.rels,
            spouses: relationType === "spouse" ? addUnique(person.rels.spouses, selectedPersonId) : person.rels.spouses,
            children: relationType === "parent" ? addUnique(person.rels.children, selectedPersonId) : person.rels.children,
            parents: relationType === "child" ? addUnique(person.rels.parents, selectedPersonId) : person.rels.parents,
          },
        };
      }
      return person;
    }));
    if (!await updateChartDataIncrementally(updatedData, true)) return;
    setRelationPersonId("");
    setRelationStartDate("");
    setRelationEndDate("");
    try {
      await persistTree(updatedData, mainId);
      showToast("success", "Relationship saved");
    } catch (saveError: unknown) {
      console.error("Relationship could not be saved", saveError);
      setGuestStorageAvailable(false);
      setError("The relationship is visible, but could not be saved in this browser.");
      showToast("warning", "Relationship updated, but could not be saved.");
    }
  }

  async function removeRelationship(kind: "parents" | "spouses" | "children", relatedId: string) {
    if (!selectedPersonId) return;
    startGraphUpdate();
    await waitForGraphPaint();
    const reciprocalKind = kind === "parents" ? "children" : kind === "children" ? "parents" : "spouses";
    let updatedData = normalizeChartData(data.map((person) => {
      if (person.id !== selectedPersonId && person.id !== relatedId) return person;
      const removeId = person.id === selectedPersonId ? relatedId : selectedPersonId;
      const relationKind = person.id === selectedPersonId ? kind : reciprocalKind;
      return {
        ...person,
        rels: { ...person.rels, [relationKind]: person.rels[relationKind].filter((id) => id !== removeId) },
        data: {
          ...person.data,
          relationships: Array.isArray(person.data.relationships)
            ? person.data.relationships.filter((value: unknown) => !(value && typeof value === "object" && (value as { personId?: unknown }).personId === removeId))
            : person.data.relationships,
        },
      };
    }));
    if (kind === "parents" || kind === "children") {
      updatedData = reconcileRemovedParentFamilyMetadata(data, updatedData, selectedPersonId, relatedId);
    }
    if (!await updateChartDataIncrementally(updatedData, true)) return;
    if (relationPersonId === relatedId) setRelationPersonId("");
    try {
      await persistTree(updatedData, mainId);
      showToast("success", "Relationship removed");
    } catch (saveError: unknown) {
      console.error("Relationship could not be removed", saveError);
      setGuestStorageAvailable(false);
      setError("The relationship was removed from the view, but could not be saved in this browser.");
      showToast("warning", "Relationship removed, but could not be saved.");
    }
  }

  async function applyImportedData(importedData: Data, nextMainId: string, nextLayoutMode: LayoutMode, gedcomFile?: File) {
    const previousData = data;
    const previousMainId = mainId;
    let keepImportChoiceOpen = false;
    let layoutApplied = false;
    startGraphUpdate();
    remoteMainIdRef.current = nextMainId;
    remoteSettingsKeyRef.current = `${nextLayoutMode}:${showAllPeople}:${ancestryDepth}:${progenyDepth}`;
    try {
      setLayoutMode(nextLayoutMode);
      setError(null);
      setSearch("");
      await waitForGraphPaint();
      const laidOutData = await requestAndRenderLayout(importedData, nextMainId, nextLayoutMode, showAllPeople, ancestryDepth, progenyDepth, "fit", gedcomFile);
      if (!laidOutData) throw new Error("Layout request was superseded");
      layoutApplied = true;
      await persistTree(laidOutData, nextMainId, "Imported family tree", Boolean(session.data?.user));
      finishGraphUpdate();
      await waitForGraphAnimation();
      showToast("success", `Imported ${laidOutData.length} people`);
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
        finishGraphUpdate();
        await waitForGraphAnimation();
        setPendingImport({
          data: importedData,
          mainId: nextMainId,
          people: importedData.length,
          maxPartners: Math.max(0, ...importedData.map((person) => person.rels.spouses.length)),
          maxConnections: Math.max(0, ...importedData.map((person) => person.rels.parents.length + person.rels.spouses.length + person.rels.children.length)),
          gedcomFile,
          reason: "detailed-failed",
        });
        return;
      }
      finishGraphUpdate();
      await waitForGraphAnimation();
      const message = getImportErrorMessage(importError);
      setError(message);
      showToast("error", message);
    } finally {
      if (!keepImportChoiceOpen) setPendingImport(null);
    }
  }

  function chooseImportLayout(nextLayoutMode: LayoutMode) {
    if (!pendingImport) return;
    const importChoice = pendingImport;
    flushSync(() => setPendingImport(null));
    void applyImportedData(importChoice.data, importChoice.mainId, nextLayoutMode, importChoice.gedcomFile);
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
      const contents = await file.text();
      const trimmedContents = contents.replace(/^\uFEFF/, "").trim();
      if (/^<!doctype\s+html|^<html[\s>]/i.test(trimmedContents)) {
        throw new Error("The selected file is an HTML page, not a GEDCOM or GedFlow JSON file.");
      }
      let importedData: Data;
      if (file.name.toLowerCase().endsWith(".json")) {
        try {
          importedData = parseGedflowJson(JSON.parse(trimmedContents));
        } catch (jsonError: unknown) {
          throw new Error("The selected JSON file is invalid or uses an unsupported format.", { cause: jsonError });
        }
      } else {
        importedData = await parseGedcomInWorker(contents);
      }
      if (!Array.isArray(importedData) || importedData.length === 0) {
        throw new Error("The selected file does not contain any people");
      }
      const maxPartners = Math.max(0, ...importedData.map((person) => person.rels.spouses.length));
      const maxConnections = Math.max(0, ...importedData.map((person) => person.rels.parents.length + person.rels.spouses.length + person.rels.children.length));
      const needsChoice = importedData.length > IMPORT_LAYOUT_LIMITS.people
        || maxPartners > IMPORT_LAYOUT_LIMITS.partners
        || maxConnections > IMPORT_LAYOUT_LIMITS.connections;
      const nextMainId = getInitialMainId(importedData);
      if (needsChoice) {
        setPendingImport({ data: importedData, mainId: nextMainId, people: importedData.length, maxPartners, maxConnections, gedcomFile: file.name.toLowerCase().endsWith(".ged") ? file : undefined, reason: "threshold" });
        finishGraphUpdate();
        await waitForGraphAnimation();
        return;
      }
      await applyImportedData(importedData, nextMainId, "detailed", file.name.toLowerCase().endsWith(".ged") ? file : undefined);
    } catch (importError: unknown) {
      console.error("Family tree import failed", importError);
      finishGraphUpdate();
      await waitForGraphAnimation();
      const message = getImportErrorMessage(importError);
      setError(message);
      showToast("error", message);
    }
  }

  function exportJson() {
    const blob = new Blob([JSON.stringify(createGedflowJson(data), null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "gedflow-family-tree.json";
    link.click();
    URL.revokeObjectURL(url);
  }

  function exportGedcom() {
    const blob = new Blob([createGedcom(data)], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "gedflow-family-tree.ged";
    link.click();
    URL.revokeObjectURL(url);
  }

  async function clearGuestData() {
    await deleteGuestTree();
    setGuestDataSaved(false);
    setActiveTreeStorage(null);
    setData([]);
    setMainId("");
    setSearch("");
    setError("Guest data was deleted.");
    showToast("info", "Guest data was deleted");
  }

  return (
    <main className={`family-tree-page${showLayoutDebug ? " layout-debug-enabled" : ""}`}>
      <div ref={chartContainerRef} id="FamilyChart" className={`f3${graphUpdating ? " graph-updating" : ""}`} />
      {graphUpdating && <div className={`graph-loading${graphLoaderFading ? " graph-loading-fading" : ""}`} role="status" aria-label="Updating family graph" aria-live="polite"><span key={graphAnimationId} className="graph-loading-compositor" aria-hidden="true" dangerouslySetInnerHTML={{ __html: loadingAnimationSvg }} /></div>}
      {toast && <div className={`gedflow-toast gedflow-toast-${toast.kind}`} role={toast.kind === "error" ? "alert" : "status"} aria-live="polite"><span className="gedflow-toast-icon" aria-hidden="true">{toast.kind === "success" ? "✓" : toast.kind === "error" ? "!" : toast.kind === "warning" ? "⚠" : "i"}</span>{toast.message}</div>}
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
          {pendingImport.reason === "detailed-failed" && <button type="button" className="layout-choice-cancel" onClick={() => void cancelPendingImport()}>Cancel import</button>}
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
          <button type="button" className="account-trigger" aria-label="Account" aria-expanded={accountOpen} aria-controls="account-popup" onClick={() => session.data?.user ? void navigate({ to: "/account" }) : setAccountOpen((open) => !open)}>
            {session.data?.user ? <AccountAvatar className="account-trigger-avatar" user={session.data.user} size={32} alt="" /> : <svg className="account-trigger-icon account-trigger-user-icon" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="8" r="3.5" fill="none" stroke="currentColor" strokeWidth="1.8" /><path d="M4.5 20c.9-3.2 3.4-5 7.5-5s6.6 1.8 7.5 5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" /></svg>}
          </button>
          {accountOpen && <section id="account-popup" className="account-popup" aria-label="Account">
            <div className="account-panel-heading">
              <span>{session.data?.user ? "Your account" : "Welcome to GedFlow"}</span>
              <button type="button" className="account-popup-close" onClick={() => setAccountOpen(false)} aria-label="Close account popup">×</button>
            </div>
            {session.data?.user ? (
              <>
                <p className="account-user">{session.data.user.name}<br /><small>{session.data.user.email}</small></p>
                {guestDataSaved && <button type="button" className="full-width-control control-button control-button-lime" onClick={() => void migrateGuestTree()} disabled={accountBusy}>Save guest tree to account</button>}
                <button type="button" className="full-width-control control-button" onClick={() => void authClient.signOut()} disabled={accountBusy}>Sign out</button>
              </>
            ) : (
              <form className="account-form" onSubmit={(event) => void submitAccount(event)}>
                {accountMode === "sign-up" && <input aria-label="Name" value={accountName} onChange={(event) => setAccountName(event.target.value)} placeholder="Name" autoComplete="name" />}
                <input aria-label="Email" type="email" value={accountEmail} onChange={(event) => setAccountEmail(event.target.value)} placeholder="Email" autoComplete="email" required />
                <input aria-label="Password" type="password" value={accountPassword} onChange={(event) => setAccountPassword(event.target.value)} placeholder="Password" autoComplete={accountMode === "sign-in" ? "current-password" : "new-password"} minLength={8} required />
                <button type="submit" className="full-width-control control-button control-button-lime" disabled={accountBusy}>{accountBusy ? "Please wait…" : accountMode === "sign-in" ? "Sign in" : "Create account"}</button>
                <button type="button" className="account-mode-toggle" onClick={() => setAccountMode(accountMode === "sign-in" ? "sign-up" : "sign-in")}>{accountMode === "sign-in" ? "Create an account" : "Already have an account? Sign in"}</button>
              </form>
            )}
            {accountMessage && <p className="account-message" role="status">{accountMessage}</p>}
          </section>}
      </div>

      <section className="gedflow" aria-label="GedFlow controls">
        <div className="logo">
          <div><img src="/gf_green.svg" alt="GedFlow Logo" /></div>
          <h1>GedFlow</h1>
        </div>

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
            <h2>Settings</h2>
            <div className="tree-control-group">
              <label htmlFor="gedcom-upload">Upload .ged file:</label>
              <input
                id="gedcom-upload"
                type="file"
                accept=".ged,.json,application/json"
                onChange={(event) => {
                  const file = event.currentTarget.files?.[0];
                  event.currentTarget.value = "";
                  if (file) void importFile(file);
                }}
              />
              <div className="upload">Click or Drag &amp; Drop</div>
            </div>

            <button type="button" className="full-width-control control-button" onClick={() => void forceLayoutRefresh()} disabled={graphUpdating || data.length === 0}>
              Force layout refresh
            </button>

            <div className="export-actions" aria-label="Export tree">
              <button type="button" className="control-button export-json-button" onClick={exportJson}>
                Export JSON
              </button>
              <button type="button" className="control-button export-gedcom-button" onClick={exportGedcom} disabled={data.length === 0}>
                Export GEDCOM
              </button>
            </div>

            {guestDataSaved && (
              <div role="status">
                <p>Guest data is stored in this browser and expires after inactivity.</p>
                <button type="button" className="full-width-control control-button control-button-danger" onClick={() => void clearGuestData()}>
                  Delete guest data
                </button>
              </div>
            )}
            {!guestStorageAvailable && <p role="alert">Browser storage is unavailable; guest data is only held in memory.</p>}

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
                  <select className="person-select" value={mainId} onChange={(event) => setMainId(event.target.value)}>
                    {filteredPeople.map((person) => (
                      <option key={person.id} value={person.id}>{getDisplayName(person)}</option>
                    ))}
                  </select>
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
                <select id="ancestry-depth" value={ancestryDepth} onChange={(event) => setAncestryDepth(Number(event.target.value))}>
                  <option value={1}>1 generation</option><option value={2}>2 generations</option><option value={3}>3 generations</option><option value={5}>5 generations</option><option value={10}>10 generations</option><option value={30}>All available</option>
                </select>
              </div>
              <div className="tree-filter-field">
                <label htmlFor="progeny-depth">Descendants</label>
                <small>Below the root person</small>
                <select id="progeny-depth" value={progenyDepth} onChange={(event) => setProgenyDepth(Number(event.target.value))}>
                  <option value={1}>1 generation</option><option value={2}>2 generations</option><option value={3}>3 generations</option><option value={5}>5 generations</option><option value={10}>10 generations</option><option value={30}>All available</option>
                </select>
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
              <input className="tree-filter-check-input" type="checkbox" checked={showLayoutDebug} onChange={(event) => setShowLayoutDebug(event.target.checked)} />
              <span className="tree-filter-check-switch" aria-hidden="true" />
              <span className="tree-filter-check-content">
                <strong>Layout debug</strong>
                <small>Show red and blue markers and the crossing count.</small>
              </span>
            </label>

            {loading && <p role="status">Loading family tree…</p>}
            {error && <p role="alert">{error}</p>}
          </div>
        </aside>
      </section>

      {selectedPersonId && personDraft && (
        <aside className="person-editor-panel" aria-label="Edit person">
          <section className="person-editor">
            <div className="person-editor-heading">
              <h3>Edit person</h3>
              <button type="button" className="editor-close" onClick={() => setSelectedPersonId(null)} aria-label="Close editor">×</button>
            </div>
            <p className="person-editor-id">ID: {selectedPersonId}</p>
            <label>
              Name
              <input value={personDraft.name} onChange={(event) => setPersonDraft({ ...personDraft, name: event.target.value })} />
            </label>
            <label>
              Birth date
                  <input value={personDraft.birthday} onChange={(event) => setPersonDraft({ ...personDraft, birthday: event.target.value })} placeholder={`e.g. ${getBirthDateExample()}`} />
            </label>
            <label>
              Birth place
              <LocationPicker text={personDraft.birthPlace} value={personDraft.birthLocation} onTextChange={(birthPlace) => setPersonDraft({ ...personDraft, birthPlace })} onChange={(birthLocation) => setPersonDraft({ ...personDraft, birthLocation })} />
            </label>
            <div className="person-editor-subheading">Death details</div>
            <label>
              Death date
              <input value={personDraft.deathDate} onChange={(event) => setPersonDraft({ ...personDraft, deathDate: event.target.value })} placeholder="Optional" />
            </label>
            <label>
              Death place
              <LocationPicker text={personDraft.deathPlace} value={personDraft.deathLocation} onTextChange={(deathPlace) => setPersonDraft({ ...personDraft, deathPlace })} onChange={(deathLocation) => setPersonDraft({ ...personDraft, deathLocation })} />
            </label>
            <label>
              Gender
              <select value={personDraft.gender} onChange={(event) => setPersonDraft({ ...personDraft, gender: event.target.value as PersonDraft["gender"] })}>
                <option value="U">Unknown</option>
                <option value="F">Female</option>
                <option value="M">Male</option>
              </select>
            </label>
            <label>
              Notes
              <textarea value={personDraft.notes} onChange={(event) => setPersonDraft({ ...personDraft, notes: event.target.value })} rows={4} />
            </label>
            <div className="person-images-editor">
              <div className="person-images-heading">
                <span>Images</span>
                <small>{personDraft.images.length} saved</small>
              </div>
              <label className="image-upload-dropzone">
                <input type="file" accept="image/*" multiple onChange={(event) => { void selectPersonImages(event.target.files || undefined); event.currentTarget.value = ""; }} />
                <span className="image-upload-icon" aria-hidden="true">＋</span>
                <span><strong>Add images</strong><small>Choose one or more files</small></span>
              </label>
              {personDraft.images.length > 0 && (
                <div className="person-image-grid" aria-label="Saved person images">
                  {personDraft.images.map((image) => (
                    <div className={`person-image-item${personDraft.primaryImageId === image.id ? " is-primary" : ""}`} key={image.id}>
                      <img src={image.src} alt={image.name} />
                      <label className="person-image-primary">
                        <input type="radio" name="primary-person-image" checked={personDraft.primaryImageId === image.id} onChange={() => setPrimaryImage(image.id)} />
                        <span>Card image</span>
                      </label>
                      <button type="button" className="person-image-remove" onClick={() => removePersonImage(image.id)} aria-label={`Remove ${image.name}`}>×</button>
                    </div>
                  ))}
                </div>
              )}
            </div>
            <button type="button" className="control-button editor-save-button" onClick={() => void savePerson()}>
              <span aria-hidden="true">✓</span>
              Save changes
            </button>
            <div className="relationship-editor">
              <h4>Relationships</h4>
              <div className="relationship-list">
                {(["parents", "spouses", "children"] as const).map((kind) => {
                  const related = selectedPersonId ? data.find((person) => person.id === selectedPersonId)?.rels[kind] || [] : [];
                  return related.length > 0 ? (
                    <div key={kind} className="relationship-group"><strong>{kind}</strong><div className="relationship-items" onPointerDown={() => startGraphUpdate()}>{related.map((id) => data.find((person) => person.id === id)).filter(Boolean).map((person) => <span className="relationship-item" key={person!.id}><span>{getDisplayName(person!)}</span><button type="button" onClick={() => void removeRelationship(kind, person!.id)} aria-label={`Remove ${getDisplayName(person!)} relationship`}>×</button></span>)}</div></div>
                  ) : null;
                })}
              </div>
              <div className="relationship-fields">
                <select value={relationType} onChange={(event) => setRelationType(event.target.value as RelationType)} aria-label="Relationship type">
                  <option value="spouse">Partner</option>
                  <option value="parent">Parent</option>
                  <option value="child">Child</option>
                </select>
                <select value={relationPersonId} onChange={(event) => setRelationPersonId(event.target.value)} aria-label="Person to relate">
                  <option value="">Choose a person…</option>
                  {data.filter((person) => person.id !== selectedPersonId).map((person) => (
                    <option key={person.id} value={person.id}>{getDisplayName(person)}</option>
                  ))}
                </select>
              </div>
              <div className="relationship-date-fields">
                <input value={relationStartDate} onChange={(event) => setRelationStartDate(event.target.value)} placeholder="Start date" aria-label="Relationship start date" />
                <input value={relationEndDate} onChange={(event) => setRelationEndDate(event.target.value)} placeholder="End date" aria-label="Relationship end date" />
              </div>
              <button type="button" className="control-button relationship-add-button" onPointerDown={() => startGraphUpdate()} onClick={() => void addRelationship()} disabled={!relationPersonId}>
                Add relationship
              </button>
            </div>
          </section>
        </aside>
      )}
    </main>
  );
}
