import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import type { ResearchMedia } from '@gedflow/api/domain/research';
import { CalendarDays, Camera, ImagePlus, MapPin, Pencil, Plus, Search, Trash2, X } from 'lucide-react';
import { collectGalleryImages, editableGalleryMedia, researchUploadError, RESEARCH_IMAGE_TYPES, safeResearchImage, type GalleryImage } from '../utils/research-content';
import { ResearchPeople, ResearchPeoplePicker, type ResearchContentProps } from './research-content-fields';
import './research-content.css';
import { SearchableSelect } from './searchable-select';
import './research-gallery-design.css';
import { useResearchFileDrop } from './use-research-file-drop';

type MediaDraft = ResearchMedia & { placeName: string; latitude: string; longitude: string };

function PhotographPreview({ image, data, onPersonSelect, onClose }: { image: GalleryImage; data: ResearchContentProps['data']; onPersonSelect?: (id: string) => void; onClose: () => void }) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const headingId = useId();
  useEffect(() => {
    const previousFocus = document.activeElement as HTMLElement | null;
    dialogRef.current?.showModal();
    return () => { dialogRef.current?.close(); previousFocus?.focus({ preventScroll: true }); };
  }, []);
  return <dialog ref={dialogRef} className="research-image-dialog" aria-labelledby={headingId} onCancel={event => { event.preventDefault(); onClose(); }} onClick={event => { if (event.target === event.currentTarget) { const rect = event.currentTarget.getBoundingClientRect(); if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) onClose(); } }}>
    <header><h2 id={headingId}>{image.title}</h2><button type="button" className="research-dialog-close" onClick={onClose} aria-label="Foto schließen"><X size={20} aria-hidden="true" /></button></header>
    <img src={image.src} alt={image.title} referrerPolicy="no-referrer" />
    <footer>{image.date && <span className="research-preview-date"><CalendarDays size={16} aria-hidden="true" />{image.date}</span>}{image.place && <span><MapPin size={16} aria-hidden="true" />{image.place.name} ({image.place.lat}, {image.place.lon})</span>}<ResearchPeople data={data} personIds={image.personIds} onPersonSelect={onPersonSelect ? id => { onClose(); onPersonSelect(id); } : undefined} /></footer>
  </dialog>;
}

function PhotographRemoval({ title, busy, error, onCancel, onConfirm, fallbackFocus }: { title: string; busy: boolean; error: string; onCancel: () => void; onConfirm: () => void; fallbackFocus: () => void }) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const headingId = useId();
  const descriptionId = useId();
  useEffect(() => {
    const previousFocus = document.activeElement as HTMLElement | null;
    const dialog = dialogRef.current;
    dialog?.showModal();
    cancelRef.current?.focus();
    return () => {
      dialog?.close();
      if (previousFocus?.isConnected) previousFocus.focus({ preventScroll: true });
      else fallbackFocus();
    };
  }, []);
  return <dialog ref={dialogRef} className="research-photo-removal-dialog" role="alertdialog" aria-labelledby={headingId} aria-describedby={descriptionId} aria-busy={busy} onCancel={event => { event.preventDefault(); if (!busy) onCancel(); }}>
    <span className="research-photo-removal-mark" aria-hidden="true"><Trash2 size={22} /></span>
    <h2 id={headingId}>Foto entfernen?</h2>
    <p id={descriptionId}>„{title}“ wird aus der Galerie entfernt. Verknüpfte Personen bleiben erhalten.</p>
    {error && <p className="research-content-error" role="alert">{error}</p>}
    <div className="research-form-actions"><button ref={cancelRef} type="button" className="control-button research-photo-removal-cancel" disabled={busy} onClick={onCancel}>Abbrechen</button><button type="button" className="control-button research-danger" disabled={busy} onClick={onConfirm}>{busy ? 'Wird entfernt…' : 'Foto entfernen'}</button></div>
  </dialog>;
}

export function ResearchGallery({ data, research, onChange, readOnly = false, onPersonSelect }: ResearchContentProps) {
  const [query, setQuery] = useState('');
  const [personId, setPersonId] = useState('');
  const [draft, setDraft] = useState<MediaDraft | null>(null);
  const [previewId, setPreviewId] = useState('');
  const [confirmRemoval, setConfirmRemoval] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [imageBusy, setImageBusy] = useState(false);
  const [error, setError] = useState('');
  const headingId = useId();
  const titleRef = useRef<HTMLInputElement>(null);
  const addButtonRef = useRef<HTMLButtonElement>(null);
  const uploadVersion = useRef(0);
  const images = collectGalleryImages(data, research);
  const preview = images.find(image => image.id === previewId);
  const removal = images.find(image => image.id === confirmRemoval && image.editable);
  const matching = images.filter(image => (!personId || image.personIds.includes(personId)) && `${image.title} ${image.place?.name || ''} ${image.date || ''}`.toLocaleLowerCase().includes(query.toLocaleLowerCase()));
  const editing = draft && research.media.some(image => image.id === draft.id);
  const fileDrop = useResearchFileDrop(readOnly || busy || imageBusy || Boolean(confirmRemoval), file => void loadImage(file), setError);
  function startEditing(image?: ResearchMedia) {
    uploadVersion.current++;
    setDraft(image ? { ...editableGalleryMedia(image), placeName: image.place?.name || '', latitude: image.place ? String(image.place.lat) : '', longitude: image.place ? String(image.place.lon) : '' } : { id: crypto.randomUUID(), title: '', src: '', personIds: [], placeName: '', latitude: '', longitude: '' });
    setError(''); setConfirmRemoval(null); setImageBusy(false);
    requestAnimationFrame(() => titleRef.current?.focus());
  }
  async function loadImage(file?: File) {
    if (!file || readOnly || busy || imageBusy) return;
    setError('');
    const uploadError = researchUploadError(file);
    if (uploadError) { setError(uploadError); return; }
    if (!draft) startEditing();
    const version = ++uploadVersion.current;
    setImageBusy(true);
    try {
      const src = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(new Error('Das Foto konnte nicht gelesen werden. Wähle die Datei erneut aus.'));
        reader.readAsDataURL(file);
      });
      if (!safeResearchImage(src)) throw new Error('Das Dateiformat dieses Fotos wird nicht unterstützt.');
      if (version === uploadVersion.current) setDraft(current => current ? { ...current, src, title: current.title || file.name.replace(/\.[^.]+$/, '').slice(0, 300) } : current);
    } catch (cause) { if (version === uploadVersion.current) setError(cause instanceof Error ? cause.message : 'Das Foto konnte nicht geladen werden.'); }
    finally { if (version === uploadVersion.current) setImageBusy(false); }
  }
  async function save(event: FormEvent) {
    event.preventDefault();
    if (!draft || busy || imageBusy || readOnly) return;
    if (!draft.title.trim() || !safeResearchImage(draft.src)) { setError('Wähle ein Foto aus und gib ihm einen Titel.'); return; }
    const hasLocation = Boolean(draft.placeName.trim() || draft.latitude.trim() || draft.longitude.trim());
    const lat = Number(draft.latitude), lon = Number(draft.longitude);
    if (hasLocation && (!draft.placeName.trim() || !draft.latitude.trim() || !draft.longitude.trim() || !Number.isFinite(lat) || Math.abs(lat) > 90 || !Number.isFinite(lon) || Math.abs(lon) > 180)) { setError('Ergänze den Ortsnamen sowie einen Breitengrad von −90 bis 90 und einen Längengrad von −180 bis 180.'); return; }
    const { placeName, latitude: _lat, longitude: _lon, place: _place, ...entry } = draft;
    const saved: ResearchMedia = { ...entry, title: entry.title.trim(), ...(entry.date?.trim() ? { date: entry.date.trim() } : {}), ...(hasLocation ? { place: { name: placeName.trim(), lat, lon } } : {}) };
    setBusy(true); setError('');
    try { await onChange({ ...research, media: editing ? research.media.map(image => image.id === saved.id ? saved : image) : [...research.media, saved] }); setDraft(null); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Das Foto konnte nicht gespeichert werden. Versuche es erneut.'); }
    finally { setBusy(false); }
  }
  async function remove(id: string) {
    if (busy || readOnly) return;
    setBusy(true); setError('');
    try { await onChange({ ...research, media: research.media.filter(image => image.id !== id) }); setConfirmRemoval(null); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Das Foto konnte nicht entfernt werden. Versuche es erneut.'); }
    finally { setBusy(false); }
  }
  return <section className="research-gallery research-content research-file-drop" aria-labelledby={headingId} {...fileDrop}>
    <header className="research-section-heading">
      <div><h2 id={headingId}>Familienfotos</h2><p>Gesichter, Orte und gemeinsame Erinnerungen.</p></div>
      {!readOnly && <button ref={addButtonRef} type="button" className="control-button research-primary" disabled={busy || Boolean(draft)} onClick={() => startEditing()}><Plus size={18} aria-hidden="true" />Foto hinzufügen</button>}
    </header>
    {!readOnly && <p className="research-drop-hint">Ein Foto hierher ziehen oder über „Foto hinzufügen“ auswählen. Bis 10 MiB pro Datei.</p>}
    {error && !removal && <p className="research-content-error" role="alert">{error}</p>}
    {draft && !readOnly && <form className="research-entry-form research-image-form" aria-label={editing ? 'Foto bearbeiten' : 'Foto hinzufügen'} onSubmit={event => void save(event)}>
      <fieldset disabled={busy}>
        <legend>{editing ? 'Foto bearbeiten' : 'Ein Foto für dein Familienarchiv'}</legend>
        <div className="research-image-form-layout">
          <div className="research-upload-preview">
            <div className="research-upload-image">{draft.src ? <img src={draft.src} alt="Vorschau des Fotos" referrerPolicy="no-referrer" /> : <div className="research-upload-placeholder"><ImagePlus size={38} aria-hidden="true" /><span>Ein Stück Familiengeschichte</span></div>}</div>
            <label>{draft.src ? 'Anderes Foto wählen' : 'Foto auswählen'}<input type="file" accept={RESEARCH_IMAGE_TYPES.join(',')} disabled={imageBusy} onChange={event => void loadImage(event.target.files?.[0])} /></label>
            <small>PNG, JPEG, WebP, GIF oder AVIF · bis 10 MiB</small>
            {imageBusy && <p role="status">Foto wird eingelesen…</p>}
          </div>
          <div className="research-image-fields">
            <label>Titel<input ref={titleRef} required maxLength={300} placeholder="Was ist auf dem Foto zu sehen?" value={draft.title} onChange={event => setDraft({ ...draft, title: event.target.value })} /></label>
            <label>Aufnahmedatum<input maxLength={100} placeholder="z. B. 1920 oder 07.12.1920" value={draft.date || ''} onChange={event => setDraft({ ...draft, date: event.target.value })} /></label>
            <ResearchPeoplePicker data={data} value={draft.personIds} onChange={personIds => setDraft({ ...draft, personIds })} />
            <details className="research-location-fields" open={Boolean(draft.place)}>
              <summary><MapPin size={16} aria-hidden="true" />Aufnahmeort <span>optional</span></summary>
              <label>Ortsname<input maxLength={500} placeholder="Stadt oder Ort der Aufnahme" value={draft.placeName} onChange={event => setDraft({ ...draft, placeName: event.target.value })} /></label>
              <div className="research-coordinate-fields">
                <label>Breitengrad<input type="number" step="any" min={-90} max={90} placeholder="52.5200" value={draft.latitude} onChange={event => setDraft({ ...draft, latitude: event.target.value })} /></label>
                <label>Längengrad<input type="number" step="any" min={-180} max={180} placeholder="13.4050" value={draft.longitude} onChange={event => setDraft({ ...draft, longitude: event.target.value })} /></label>
              </div>
              <small>Mit Koordinaten erscheint das Foto auch auf der Familienkarte.</small>
            </details>
          </div>
        </div>
      </fieldset>
      <div className="research-form-actions">
        <button type="submit" className="control-button research-primary" disabled={busy || imageBusy}>{busy ? 'Wird gespeichert…' : 'Foto speichern'}</button>
        <button type="button" className="control-button" disabled={busy} onClick={() => { uploadVersion.current++; setDraft(null); setImageBusy(false); setError(''); }}>Abbrechen</button>
      </div>
    </form>}
    <div className="research-gallery-filter">
      <label className="research-photo-search">Fotos durchsuchen<span><Search size={18} aria-hidden="true" /><input type="search" value={query} onChange={event => setQuery(event.target.value)} placeholder="Titel, Ort oder Jahr" /></span></label>
      <label>Person<SearchableSelect aria-label="Person" value={personId} onChange={event => setPersonId(event.target.value)}><option value="">Alle Personen</option>{data.filter(person => images.some(image => image.personIds.includes(person.id))).map(person => <option key={person.id} value={person.id}>{String(person.data.label || person.data.name || person.id)}</option>)}</SearchableSelect></label>
      <span className="research-photo-count" aria-live="polite">{matching.length}<span>{matching.length === 1 ? 'Foto' : 'Fotos'}</span></span>
    </div>
    {matching.length ? <div className="research-gallery-grid">{matching.map(image => <article key={image.id} className="research-photo">
      <button type="button" className="research-photo-open" aria-label={`Foto öffnen: ${image.title}`} onClick={() => setPreviewId(image.id)}><img src={image.src} alt={image.title} loading="lazy" referrerPolicy="no-referrer" /></button>
      <div className="research-photo-caption">
        <div className="research-photo-title"><h3>{image.title}</h3>{!readOnly && image.editable && <div className="research-icon-actions">
          <button type="button" title="Foto bearbeiten" aria-label={`Foto bearbeiten: ${image.title}`} disabled={busy || Boolean(draft)} onClick={() => startEditing(image)}><Pencil size={16} aria-hidden="true" /></button>
          <button type="button" title="Foto entfernen" aria-label={`Foto entfernen: ${image.title}`} disabled={busy || Boolean(draft)} onClick={() => { setError(''); setConfirmRemoval(image.id); }}><Trash2 size={16} aria-hidden="true" /></button>
        </div>}</div>
        <div className="research-photo-context">{image.date && <span className="research-photo-date"><CalendarDays size={14} aria-hidden="true" />{image.date}</span>}{image.place && <span className="research-photo-place"><MapPin size={14} aria-hidden="true" />{image.place.name}</span>}</div>
        <ResearchPeople data={data} personIds={image.personIds} onPersonSelect={onPersonSelect} />
        {!image.editable && <small className="research-photo-origin">Aus den Fotos dieser Person</small>}
      </div>
    </article>)}</div> : <div className="research-gallery-empty">
      <div className="research-gallery-empty-art" aria-hidden="true"><span></span><span></span><Camera size={32} /></div>
      <h3>{images.length ? 'Keine passenden Fotos' : 'Das Familienalbum beginnt hier'}</h3>
      <p>{images.length ? 'Versuche einen anderen Titel, Ort oder ein anderes Jahr. Du kannst auch eine andere Person auswählen.' : 'Fotos aus deinem Stammbaum werden hier gesammelt. Ergänze Aufnahmen mit Personen, Datum und Ort, damit Erinnerungen ihren Zusammenhang behalten.'}</p>
      {!images.length && !readOnly && !draft && <button type="button" className="control-button research-primary" disabled={busy} onClick={() => startEditing()}><Plus size={18} aria-hidden="true" />Erstes Foto hinzufügen</button>}
    </div>}
    {preview && <PhotographPreview image={preview} data={data} onPersonSelect={onPersonSelect} onClose={() => setPreviewId('')} />}
    {removal && !readOnly && <PhotographRemoval title={removal.title} busy={busy} error={error} onCancel={() => { setConfirmRemoval(null); setError(''); }} onConfirm={() => void remove(removal.id)} fallbackFocus={() => addButtonRef.current?.focus({ preventScroll: true })} />}
  </section>;
}
