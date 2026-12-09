import { useId, useRef, useState, type FormEvent } from 'react';
import type { ResearchNote } from '@gedflow/api/domain/research';
import { FileText, Plus, Pencil, Trash2, Quote, BookOpen } from 'lucide-react';
import { deleteNotebookEntry, notebookOutline, notebookParentError, prepareNotebookEntry, safeResearchLink } from '../utils/research-content';
import { ResearchPeople, ResearchPeoplePicker, type ResearchContentProps } from './research-content-fields';
import { SearchableSelect } from './searchable-select';
import './research-content.css';
import './research-notebook-design.css';

export function ResearchNotebook({ data, research, onChange, readOnly = false, onPersonSelect }: ResearchContentProps) {
  const [selectedId, setSelectedId] = useState(research.notes[0]?.id || '');
  const [draft, setDraft] = useState<ResearchNote | null>(null);
  const [confirmRemoval, setConfirmRemoval] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const headingId = useId();
  const titleRef = useRef<HTMLInputElement>(null);
  const notes = research.notes;
  const selected = notes.find(note => note.id === selectedId) || notes[0];
  function startEditing(note?: ResearchNote, parentId?: string) {
    setDraft(note ? structuredClone(note) : { id: crypto.randomUUID(), title: '', text: '', personIds: [], sources: [], ...(parentId ? { parentId } : {}) });
    setError(''); setConfirmRemoval(false);
    requestAnimationFrame(() => titleRef.current?.focus());
  }
  async function save(event: FormEvent) {
    event.preventDefault();
    if (readOnly || !draft || busy) return;
    const parentError = notebookParentError(notes, draft.id, draft.parentId);
    if (parentError) { setError('Wähle eine vorhandene übergeordnete Notiz. Eine Notiz darf nicht in sich selbst oder einer ihrer Unternotizen liegen.'); return; }
    if (draft.sources.some(source => source.url?.trim() && !safeResearchLink(source.url.trim()))) { setError('Gib einen vollständigen Quellenlink mit http:// oder https:// ohne Zugangsdaten ein.'); return; }
    const saved = prepareNotebookEntry(draft);
    if (!saved.title) { setError('Gib dieser Notiz einen Titel.'); return; }
    setBusy(true); setError('');
    try {
      await onChange({ ...research, notes: notes.some(note => note.id === saved.id) ? notes.map(note => note.id === saved.id ? saved : note) : [...notes, saved] });
      setSelectedId(saved.id); setDraft(null);
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Die Notiz konnte nicht gespeichert werden. Versuche es erneut.'); }
    finally { setBusy(false); }
  }
  async function remove() {
    if (readOnly || !selected || busy) return;
    setBusy(true); setError('');
    try { await onChange({ ...research, notes: deleteNotebookEntry(notes, selected.id) }); setSelectedId(selected.parentId || ''); setConfirmRemoval(false); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Die Notiz konnte nicht entfernt werden. Versuche es erneut.'); }
    finally { setBusy(false); }
  }
  return <section className="research-notebook research-content" aria-labelledby={headingId}>
    <header className="research-section-heading"><div><h2 id={headingId}>Notizen</h2><p>Familiengeschichten, Entdeckungen und ihre Quellen an einem Ort.</p></div>
      {!readOnly && <button type="button" className="control-button research-primary" disabled={busy || Boolean(draft)} onClick={() => startEditing()}><Plus size={17} aria-hidden="true" />Neue Notiz</button>}
    </header>
    {error && <p className="research-content-error" role="alert">{error}</p>}
    <div className="research-notebook-layout">
      <nav className="research-note-index" aria-label="Notizverzeichnis">
        <div className="research-note-index-heading"><BookOpen size={17} aria-hidden="true" /><h3>Inhalt</h3><span>{notes.length}</span></div>
        <ul>{notebookOutline(notes).map(({ note, depth }) => <li key={note.id} style={{ paddingInlineStart: `${Math.min(depth, 8) * 12}px` }}>
          <button type="button" disabled={Boolean(draft) || busy} aria-current={selected?.id === note.id ? 'page' : undefined} onClick={() => { setSelectedId(note.id); setConfirmRemoval(false); setError(''); }}><FileText size={16} aria-hidden="true" /><span>{note.title}</span></button>
        </li>)}</ul>{!notes.length && <p className="research-empty">Hier wächst dein Familienarchiv.</p>}
      </nav>
      <div className="research-note-content">
        {draft && !readOnly ? <form className="research-entry-form research-notebook-editor" aria-label="Notiz bearbeiten" onSubmit={event => void save(event)}>
          <fieldset className="research-notebook-edit-fields" disabled={busy}><legend>{notes.some(note => note.id === draft.id) ? 'Notiz bearbeiten' : 'Neue Notiz'}</legend>
            <div className="research-notebook-editor-main">
              <label>Titel<input ref={titleRef} required maxLength={300} value={draft.title} onChange={event => setDraft({ ...draft, title: event.target.value })} /></label>
              <label>Übergeordnete Notiz<SearchableSelect aria-label="Übergeordnete Notiz" value={draft.parentId || ''} onChange={event => { const { parentId: _old, ...entry } = draft; setDraft(event.target.value ? { ...entry, parentId: event.target.value } : entry); }}><option value="">Keine – oberste Ebene</option>{notes.filter(note => !notebookParentError(notes, draft.id, note.id)).map(note => <option key={note.id} value={note.id}>{note.title}</option>)}</SearchableSelect></label>
              <label>Notiz<textarea rows={12} maxLength={100000} value={draft.text} onChange={event => setDraft({ ...draft, text: event.target.value })} placeholder="Halte fest, was du weißt, was du gefunden hast oder was du noch erforschen möchtest." /></label>
              <ResearchPeoplePicker data={data} value={draft.personIds} onChange={personIds => setDraft({ ...draft, personIds })} />
            </div>
            <div className="research-source-editor"><div className="research-notebook-source-heading"><Quote size={18} aria-hidden="true" /><h3>Quellen</h3></div>
              <p className="research-notebook-source-hint">Fundstellen machen deine Entdeckungen nachvollziehbar.</p>
              {draft.sources.map((source, index) => <fieldset key={index}><legend>Quelle {index + 1}</legend>
                <label>Quellentitel<input required maxLength={300} value={source.title} onChange={event => setDraft({ ...draft, sources: draft.sources.map((entry, i) => i === index ? { ...entry, title: event.target.value } : entry) })} /></label>
                <label>Quellenlink<input type="url" maxLength={2000} placeholder="https://…" value={source.url || ''} onChange={event => setDraft({ ...draft, sources: draft.sources.map((entry, i) => i === index ? { ...entry, url: event.target.value } : entry) })} /></label>
                <label>Zitat oder Fundstelle<textarea rows={3} maxLength={10000} placeholder="Archiv, Sammlung, Seite oder Urkundennummer" value={source.citation || ''} onChange={event => setDraft({ ...draft, sources: draft.sources.map((entry, i) => i === index ? { ...entry, citation: event.target.value } : entry) })} /></label>
                <button type="button" className="research-text-button" onClick={() => setDraft({ ...draft, sources: draft.sources.filter((_, i) => i !== index) })}>Quelle {index + 1} entfernen</button>
              </fieldset>)}<button type="button" className="control-button" disabled={draft.sources.length >= 100} onClick={() => setDraft({ ...draft, sources: [...draft.sources, { title: '' }] })}><Plus size={15} aria-hidden="true" />Quelle hinzufügen</button>
            </div>
          </fieldset><div className="research-form-actions"><button type="submit" className="control-button research-primary" disabled={busy}>{busy ? 'Wird gespeichert…' : 'Notiz speichern'}</button><button type="button" className="control-button" disabled={busy} onClick={() => { setDraft(null); setError(''); }}>Abbrechen</button></div>
        </form> : selected ? <article className={`research-note-document${selected.sources.length ? ' research-note-has-sources' : ''}`}>
          <div className="research-note-writing">
            <header className="research-note-heading"><h3>{selected.title}</h3>{!readOnly && <div className="research-icon-actions"><button type="button" disabled={busy} aria-label="Notiz bearbeiten" title="Notiz bearbeiten" onClick={() => startEditing(selected)}><Pencil size={17} aria-hidden="true" /></button><button type="button" disabled={busy} aria-label="Notiz entfernen" title="Notiz entfernen" onClick={() => setConfirmRemoval(true)}><Trash2 size={17} aria-hidden="true" /></button></div>}</header>
            <ResearchPeople data={data} personIds={selected.personIds} onPersonSelect={onPersonSelect} />
            <div className="research-note-text">{selected.text || <p className="research-empty">Diese Notiz enthält noch keinen Text.</p>}</div>
            {!readOnly && <button type="button" className="research-text-button research-note-add-child" disabled={busy} onClick={() => startEditing(undefined, selected.id)}><Plus size={16} aria-hidden="true" />Unternotiz hinzufügen</button>}
            {confirmRemoval && !readOnly && <div className="research-removal" role="group" aria-label="Entfernen der Notiz bestätigen"><strong>„{selected.title}“ entfernen?</strong><p>Unternotizen bleiben erhalten und rücken eine Ebene nach oben.</p><div className="research-form-actions"><button type="button" className="control-button research-danger" disabled={busy} onClick={() => void remove()}>{busy ? 'Wird entfernt…' : 'Notiz entfernen'}</button><button type="button" className="control-button" disabled={busy} onClick={() => setConfirmRemoval(false)}>Abbrechen</button></div></div>}
          </div>
          {selected.sources.length > 0 && <aside className="research-source-list" aria-label="Quellen dieser Notiz"><div className="research-notebook-source-heading"><Quote size={18} aria-hidden="true" /><h4>Quellen</h4><span>{selected.sources.length}</span></div><ol>{selected.sources.map((source, index) => <li key={index}>{source.url && safeResearchLink(source.url) ? <a href={safeResearchLink(source.url)} rel="noopener noreferrer" target="_blank">{source.title}</a> : <strong>{source.title}</strong>}{source.citation && <p>{source.citation}</p>}</li>)}</ol></aside>}
        </article> : <div className="research-note-placeholder"><BookOpen size={34} aria-hidden="true" /><h3>Raum für deine Familiengeschichte</h3><p>{readOnly ? 'Für diesen Stammbaum sind noch keine Notizen verfügbar.' : 'Sammle Geschichten, Transkriptionen und offene Fragen. Verknüpfe sie mit Personen und halte ihre Quellen fest.'}</p>{!readOnly && <span>Lege mit „Neue Notiz“ deinen ersten Eintrag an.</span>}</div>}
      </div>
    </div>
  </section>;
}
