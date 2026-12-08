import { useState, type FormEvent } from 'react';
import { Pencil, Trash2 } from 'lucide-react';
import type { Data } from '../types/data';
import { isRelationshipTypeUsed, removeRelationshipTypeDefinition, saveRelationshipTypeDefinition,
  type RelationshipTypeDefinition } from '../utils/relationship-type-definitions';
import { SearchableSelect } from './searchable-select';
import { RelationshipPathDesign } from './relationship-path-design';
import './relationship-type-settings.css';

const kindLabels = { partner: 'Partnership', parent_child: 'Parent and child', guardian: 'Guardianship', other: 'Other connection' };

export function RelationshipTypeSettings({ definitions, data, onChange, readOnly = false }: {
  definitions: RelationshipTypeDefinition[];
  data: Data;
  onChange: (definitions: RelationshipTypeDefinition[]) => Promise<void> | void;
  readOnly?: boolean;
}) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [label, setLabel] = useState('');
  const [kind, setKind] = useState<RelationshipTypeDefinition['type']>('other');
  const [pathStyle, setPathStyle] = useState<RelationshipTypeDefinition['pathStyle']>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const kindLocked = editingId !== null && isRelationshipTypeUsed(data, editingId);

  function reset() { setEditingId(null); setLabel(''); setKind('other'); setPathStyle(undefined); }
  async function save(event: FormEvent) {
    event.preventDefault();
    if (busy || readOnly) return;
    setError(''); setMessage(''); setBusy(true);
    try {
      const definition = { id: editingId || `custom:${crypto.randomUUID()}`, label: label.trim(), type: kind, ...(pathStyle ? { pathStyle } : {}) };
      await onChange(saveRelationshipTypeDefinition(definitions, definition, data));
      setMessage(editingId ? 'Relationship type updated.' : 'Relationship type created.');
      reset();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'The relationship type could not be saved.'); }
    finally { setBusy(false); }
  }
  async function remove(id: string) {
    if (busy || readOnly) return;
    setError(''); setMessage(''); setBusy(true);
    try {
      await onChange(removeRelationshipTypeDefinition(definitions, id, data));
      if (editingId === id) reset();
      setMessage('Relationship type removed.');
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'The relationship type could not be removed.'); }
    finally { setBusy(false); }
  }

  return <section className="relationship-type-settings" aria-label="Custom relationship types" aria-busy={busy}>
    <h3>Custom relationship types</h3>
    <p>Create names for connections that matter to this tree. Types travel with GedFlow and GEDCOM exports, including types that have not been used yet.</p>
    {definitions.length === 0 ? <p>No custom relationship types yet.</p> : <ul className="relationship-type-list">{definitions.map(definition => {
      const used = isRelationshipTypeUsed(data, definition.id);
      return <li key={definition.id}><div><strong>{definition.label}</strong><small>{kindLabels[definition.type]}{used ? ' · In use' : ''}</small></div>
        {!readOnly && <div className="relationship-type-actions">
          <button type="button" className="control-button relationship-type-icon-button" disabled={busy} title="Edit relationship type" aria-label={`Edit relationship type ${definition.label}`} onClick={() => {
            setEditingId(definition.id); setLabel(definition.label); setKind(definition.type); setPathStyle(definition.pathStyle); setError(''); setMessage('');
          }}><Pencil aria-hidden="true" /></button>
          <button type="button" className="control-button relationship-type-icon-button" disabled={busy || used} title={used ? 'Update the relationships using this type before removing it.' : 'Remove relationship type'}
            aria-label={`Remove relationship type ${definition.label}`} onClick={() => void remove(definition.id)}><Trash2 aria-hidden="true" /></button>
        </div>}
      </li>;
    })}</ul>}
    {!readOnly && <form onSubmit={event => void save(event)} className="relationship-type-form">
      <fieldset disabled={busy} className="person-details-group">
        <legend>{editingId ? 'Edit relationship type' : 'Add relationship type'}</legend>
        <label>Name<input value={label} onChange={event => setLabel(event.target.value)} required maxLength={100} aria-label="Custom relationship type name" /></label>
        <label>Connection kind<SearchableSelect value={kind} disabled={busy || kindLocked} aria-label="Custom relationship connection kind" onChange={event => setKind(event.target.value as RelationshipTypeDefinition['type'])}>
          {Object.entries(kindLabels).map(([value, name]) => <option key={value} value={value}>{name}</option>)}
        </SearchableSelect></label>
        {kindLocked && <p>The connection kind is fixed while this type is in use. You can still change its name and path design.</p>}
        <RelationshipPathDesign key={editingId || 'new'} value={pathStyle} kind={kind} onChange={setPathStyle} />
        <div className="relationship-type-actions"><button className="control-button control-button-lime" disabled={!label.trim() || busy || (!editingId && definitions.length >= 100)}>{busy ? 'Saving…' : editingId ? 'Save type' : 'Add type'}</button>
          {editingId && <button type="button" className="control-button" disabled={busy} onClick={reset}>Cancel edit</button>}</div>
      </fieldset>
    </form>}
    {error && <p role="alert" className="relationship-type-error">{error}</p>}
    {message && <p role="status">{message}</p>}
  </section>;
}
