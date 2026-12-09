import { useId, useRef, useState, type FormEvent } from 'react';
import { Download, FileText, Pencil, Plus, Trash2 } from 'lucide-react';
import type { ResearchMedia } from '@gedflow/api/domain/research';
import { researchUploadError, safeResearchDocument } from '../utils/research-content';
import { ResearchPeople, ResearchPeoplePicker, type ResearchContentProps } from './research-content-fields';
import './research-content.css';
import './research-documents.css';
import { useResearchFileDrop } from './use-research-file-drop';

export function ResearchDocuments({ data, research, onChange, readOnly = false, onPersonSelect }: ResearchContentProps) {
  const headingId = useId();
  const titleRef = useRef<HTMLInputElement>(null);
  const uploadVersion = useRef(0);
  const [draft, setDraft] = useState<ResearchMedia | null>(null);
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const [reading, setReading] = useState(false);
  const [error, setError] = useState('');
  const [removal, setRemoval] = useState('');
  const documents = research.media.filter(item => safeResearchDocument(item.src));
  const matching = documents.filter(item => item.title.toLocaleLowerCase().includes(query.toLocaleLowerCase()));
  const editing = draft && documents.some(item => item.id === draft.id);
  const fileDrop = useResearchFileDrop(readOnly || busy || reading, file => void upload(file), setError);

  function edit(item?: ResearchMedia) {
    uploadVersion.current++;
    setDraft(item ? { ...item, personIds: [...item.personIds] } : { id: crypto.randomUUID(), title: '', src: '', personIds: [] });
    setError(''); setRemoval(''); setReading(false);
    requestAnimationFrame(() => titleRef.current?.focus());
  }
  async function upload(file?: File) {
    if (!file || readOnly || busy || reading) return;
    const invalid = researchUploadError(file, true);
    setError(invalid || '');
    if (invalid) return;
    if (!draft) edit();
    const version = ++uploadVersion.current;
    setReading(true);
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(new Error('Das Dokument konnte nicht gelesen werden. Wähle die Datei erneut aus.'));
        reader.readAsDataURL(file);
      });
      // Keep arbitrary files as download-only binary attachments, including HTML/SVG.
      const src = dataUrl.replace(/^data:[^,]*;base64,/, 'data:application/octet-stream;base64,');
      if (!safeResearchDocument(src)) throw new Error('Die Datei konnte nicht gelesen werden. Wähle sie erneut aus.');
      if (version === uploadVersion.current) setDraft(current => current ? { ...current, src, fileName: file.name, title: current.title || file.name.replace(/\.[^.]+$/, '').slice(0, 300) } : current);
    } catch (cause) { if (version === uploadVersion.current) setError(cause instanceof Error ? cause.message : 'Das Dokument konnte nicht gelesen werden.'); }
    finally { if (version === uploadVersion.current) setReading(false); }
  }
  async function save(event: FormEvent) {
    event.preventDefault();
    if (!draft || busy || reading || readOnly) return;
    if (!draft.title.trim() || !safeResearchDocument(draft.src)) { setError('Wähle eine Datei aus und gib ihr einen Titel.'); return; }
    const entry = { ...draft, title: draft.title.trim() };
    setBusy(true); setError('');
    try {
      await onChange({ ...research, media: editing ? research.media.map(item => item.id === entry.id ? entry : item) : [...research.media, entry] });
      setDraft(null);
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Das Dokument konnte nicht gespeichert werden.'); }
    finally { setBusy(false); }
  }
  async function remove(id: string) {
    if (busy || readOnly) return;
    setBusy(true); setError('');
    try { await onChange({ ...research, media: research.media.filter(item => item.id !== id) }); setRemoval(''); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Das Dokument konnte nicht entfernt werden.'); }
    finally { setBusy(false); }
  }
  return <section className="research-content research-documents research-file-drop" aria-labelledby={headingId} {...fileDrop}>
    <header className="research-section-heading">
      <div><h2 id={headingId}>Familiendokumente</h2><p>Urkunden, Briefe und weitere Dateien bewahren.</p></div>
      {!readOnly && <button type="button" className="control-button research-primary" disabled={busy || Boolean(draft)} onClick={() => edit()}><Plus size={18} aria-hidden="true" />Dokument hinzufügen</button>}
    </header>
    {!readOnly && <p className="research-drop-hint">Eine Datei hierher ziehen oder über „Dokument hinzufügen“ auswählen. Alle Dateitypen · bis 10 MiB pro Datei.</p>}
    {error && <p className="research-content-error" role="alert">{error}</p>}
    {draft && !readOnly && <form className="research-entry-form" aria-label={editing ? 'Dokument bearbeiten' : 'Dokument hinzufügen'} onSubmit={event => void save(event)}>
      <fieldset disabled={busy}>
        <legend>{editing ? 'Dokument bearbeiten' : 'Ein Dokument für dein Familienarchiv'}</legend>
        <label>Titel<input ref={titleRef} required maxLength={300} value={draft.title} placeholder="z. B. Geburtsurkunde von Anna" onChange={event => setDraft({ ...draft, title: event.target.value })} /></label>
        <label>{draft.src ? 'Andere Datei wählen' : 'Datei auswählen'}<input type="file" disabled={reading} onChange={event => void upload(event.target.files?.[0])} /></label>
        <small>Alle Dateitypen · bis 10 MiB{draft.src ? ` · ${draft.fileName || 'Datei ausgewählt'}` : ''}</small>
        {reading && <p role="status">Dokument wird eingelesen…</p>}
        <ResearchPeoplePicker data={data} value={draft.personIds} onChange={personIds => setDraft({ ...draft, personIds })} />
      </fieldset>
      <div className="research-form-actions">
        <button type="submit" className="control-button research-primary" disabled={busy || reading}>{busy ? 'Wird gespeichert…' : 'Dokument speichern'}</button>
        <button type="button" className="control-button" disabled={busy} onClick={() => { uploadVersion.current++; setDraft(null); setReading(false); setError(''); }}>Abbrechen</button>
      </div>
    </form>}
    <label className="research-document-search">Dokumente durchsuchen<input type="search" value={query} placeholder="Titel der Urkunde oder Quelle" onChange={event => setQuery(event.target.value)} /></label>
    <p className="research-empty" role="status">{matching.length} {matching.length === 1 ? 'Dokument' : 'Dokumente'}</p>
    {matching.length ? <ul className="research-document-list">{matching.map(item => <li key={item.id}>
      <FileText size={28} aria-hidden="true" />
      <div className="research-document-info"><h3>{item.title}</h3><span>{item.fileName || 'PDF'}</span><ResearchPeople data={data} personIds={item.personIds} onPersonSelect={onPersonSelect} /></div>
      <div className="research-document-actions">
        <a className="control-button" href={safeResearchDocument(item.src)} download={(item.fileName || `${item.title}.pdf`).replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')} aria-label={`Dokument herunterladen: ${item.title}`}><Download size={16} aria-hidden="true" />Herunterladen</a>
        {!readOnly && <><button type="button" className="control-button" aria-label={`Dokument bearbeiten: ${item.title}`} disabled={busy || Boolean(draft)} onClick={() => edit(item)}><Pencil size={16} aria-hidden="true" />Bearbeiten</button><button type="button" className="control-button" aria-label={`Dokument entfernen: ${item.title}`} disabled={busy || Boolean(draft)} onClick={() => setRemoval(item.id)}><Trash2 size={16} aria-hidden="true" />Entfernen</button></>}
      </div>
      {removal === item.id && !readOnly && <div className="research-removal" role="group" aria-label="Entfernen des Dokuments bestätigen"><strong>Dieses Dokument entfernen?</strong><div className="research-form-actions"><button type="button" className="control-button research-danger" disabled={busy} onClick={() => void remove(item.id)}>Dokument entfernen</button><button type="button" className="control-button" disabled={busy} onClick={() => setRemoval('')}>Abbrechen</button></div></div>}
    </li>)}</ul> : <div className="research-documents-empty"><FileText size={40} aria-hidden="true" /><h3>{documents.length ? 'Keine passenden Dokumente' : 'Ein Platz für deine Familienquellen'}</h3><p>{documents.length ? 'Versuche einen anderen Titel.' : 'Füge Urkunden, Briefe oder andere Dateien hinzu und ordne sie den passenden Personen zu.'}</p></div>}
  </section>;
}
