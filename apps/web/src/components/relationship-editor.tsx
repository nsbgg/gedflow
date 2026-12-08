import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowDownUp, Pencil, Trash2, UserRound, X } from 'lucide-react';
import { formatGenealogyDate } from '@gedflow/api/domain/date-format';
import type { Data } from '../types/data';
import { getDisplayName } from '../utils/chart-data';
import { listRelationships, relationshipKinds, type RelationshipDraft } from '../utils/relationship-editing';
import type { RelationshipTypeDefinition } from '../utils/relationship-type-definitions';
import { SearchableSelect } from './searchable-select';
import './relationship-editor.css';

export type RelationshipEditorChange = { draft: RelationshipDraft } | { removeConnection: { relationshipId: string; personId: string; relatedPersonId: string } };
type Relationship = ReturnType<typeof listRelationships>[number];
export function RelationshipEditor({ data, personId, definitions, readOnly = false, onSave, onManageTypes }: {
  data: Data; personId: string; definitions: RelationshipTypeDefinition[]; readOnly?: boolean;
  onSave: (change: RelationshipEditorChange) => Promise<void>;
  onManageTypes?: () => void;
}) {
  const [draft, setDraft] = useState<RelationshipDraft | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [removing, setRemoving] = useState<{ relationshipId: string; relatedPersonId: string } | null>(null);
  const [firstIsChild, setFirstIsChild] = useState(false);
  const [relatedPersonId, setRelatedPersonId] = useState('');
  const [kindValue, setKindValue] = useState('partner');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const editForm = useRef<HTMLFieldSetElement>(null);
  const removalPrompt = useRef<HTMLDivElement>(null);
  useEffect(() => { if (draft) editForm.current?.focus(); }, [draft?.id]);
  useEffect(() => { if (removing) removalPrompt.current?.focus(); }, [removing]);
  const relationships = useMemo(() => listRelationships(data).filter(relation => [...relation.personIds, ...relation.childIds].includes(personId)), [data, personId]);
  const kinds = [...relationshipKinds, { value: 'other', label: 'Other connection', type: 'other' as const, subtype: undefined }, ...definitions.map(definition => ({ value: definition.id, label: definition.label, type: definition.type, subtype: definition.id }))];
  const labelFor = (relation: RelationshipDraft) => kinds.find(kind => kind.type === relation.type && kind.subtype === relation.subtype)?.label
    || relation.subtype || (relation.type === 'parent_child' ? 'Parent-child relationship' : relation.type === 'partner' ? 'Partnership' : relation.type === 'guardian' ? 'Guardianship' : 'Other relationship');
  const compactLabelFor = (relation: RelationshipDraft) => relationshipKinds.some(kind => kind.type === relation.type && kind.subtype === relation.subtype)
    ? labelFor(relation).replace(' parent-child', '') : labelFor(relation);
  const name = (id: string) => { const person = data.find(person => person.id === id); return person ? getDisplayName(person) : 'Unavailable person'; };
  const groups = [
    { key: 'parents', title: 'Parents', people: new Map<string, Relationship[]>() },
    { key: 'partners', title: 'Partners', people: new Map<string, Relationship[]>() },
    { key: 'children', title: 'Children', people: new Map<string, Relationship[]>() },
    { key: 'guardians', title: 'Guardians', people: new Map<string, Relationship[]>() },
    { key: 'wards', title: 'People under guardianship', people: new Map<string, Relationship[]>() },
    { key: 'other', title: 'Other connections', people: new Map<string, Relationship[]>() },
  ];
  const add = (key: string, ids: string[], relation: Relationship) => {
    const group = groups.find(group => group.key === key)!;
    for (const id of ids) if (id !== personId) group.people.set(id, [...(group.people.get(id) || []), relation]);
  };
  for (const relation of relationships) {
    if (relation.type === 'partner' || relation.type === 'other') add(relation.type === 'partner' ? 'partners' : 'other', relation.personIds, relation);
    else {
      if (relation.childIds.includes(personId)) add(relation.type === 'guardian' ? 'guardians' : 'parents', relation.personIds, relation);
      if (relation.personIds.includes(personId)) add(relation.type === 'guardian' ? 'wards' : 'children', relation.childIds, relation);
    }
  }
  const quickKind = kinds.find(kind => kind.value === kindValue) || kinds[0]!;
  const hierarchy = quickKind.type === 'parent_child' || quickKind.type === 'guardian';
  const adultRole = quickKind.type === 'guardian' ? 'Guardian' : 'Parent';
  const childRole = quickKind.type === 'guardian' ? 'Person under guardianship' : 'Child';
  const firstRole = hierarchy ? firstIsChild ? childRole : adultRole : quickKind.type === 'partner' ? 'Partner' : 'Person';
  const secondRole = hierarchy ? firstIsChild ? adultRole : childRole : firstRole;
  async function commit(change: RelationshipEditorChange) {
    setError(''); setBusy(true);
    try {
      await onSave(change);
      setDraft(null); setRemoving(null); setRelatedPersonId(''); setStartDate(''); setEndDate('');
    } catch (error) { setError(error instanceof Error ? error.message : 'The relationship could not be saved.'); }
    finally { setBusy(false); }
  }
  function addRelationship() {
    if (!relatedPersonId || !quickKind) return;
    void commit({ draft: { type: quickKind.type, subtype: quickKind.subtype,
      personIds: hierarchy ? [firstIsChild ? relatedPersonId : personId] : [personId, relatedPersonId],
      childIds: hierarchy ? [firstIsChild ? personId : relatedPersonId] : [], startDate, endDate } });
  }
  function participants(key: 'personIds' | 'childIds', label: string, maximum: number) {
    const ids = draft![key];
    return <fieldset className="relationship-participants"><legend>{label}</legend>
      {ids.map((id, index) => <div key={index} className="relationship-participant">
        <SearchableSelect disabled={busy} value={id} aria-label={`${label} ${index + 1}`} onChange={event => setDraft(current => ({ ...current!, [key]: current![key].map((value, i) => i === index ? event.target.value : value) }))}>
          <option value="">Choose a person…</option>
          {data.filter(person => person.id === id || ![...draft!.personIds, ...draft!.childIds].includes(person.id)).map(person => <option value={person.id} key={person.id}>{getDisplayName(person)}</option>)}
        </SearchableSelect>
        {ids.length > 1 && <button type="button" className="extra-person-remove" disabled={busy} aria-label={`Remove ${label.toLowerCase()} ${index + 1}`} onClick={() => setDraft(current => ({ ...current!, [key]: current![key].filter((_, i) => i !== index) }))}>×</button>}
      </div>)}
      {ids.length < maximum && <button type="button" className="control-button" disabled={busy} onClick={() => setDraft(current => ({ ...current!, [key]: [...current![key], ''] }))}>Add {label === 'Children' ? 'child' : label === 'Participants' ? 'participant' : label === 'Guardians' ? 'guardian' : 'parent'}</button>}
    </fieldset>;
  }
  const selectedKind = draft && kinds.find(kind => kind.type === draft.type && kind.subtype === draft.subtype);
  return <div className="relationship-editor">
    <div className="relationship-list">
      {groups.filter(group => ['parents', 'partners', 'children'].includes(group.key) || group.people.size).map(group => <fieldset className="person-details-group relationship-group" key={group.key}>
        <legend>{group.title} <span className="person-details-count">{group.people.size}</span></legend>
        {group.people.size ? <ul className="relationship-items">{[...group.people].map(([id, facts]) => <li className="relationship-item relationship-typed-item" key={id}>
          <UserRound aria-hidden="true" />
          <div className="relationship-person-content"><span className="relationship-person-name">{name(id)}</span>
            {facts.map(relation => <div className="relationship-row-fact" key={relation.id}>
              <span><small>{compactLabelFor(relation)}</small>
                {(relation.startDate || relation.endDate) && <small className="relationship-row-dates">{formatGenealogyDate(relation.startDate || 'Unknown start')} — {formatGenealogyDate(relation.endDate || 'No end date')}</small>}
              </span>
              {!readOnly && <span className="relationship-row-actions">
                <button type="button" disabled={busy} aria-label={`Edit relationship with ${name(id)}: ${labelFor(relation)}`} title="Edit relationship" onClick={() => { setError(''); setRemoving(null); setDraft({ ...relation, personIds: [...relation.personIds], childIds: [...relation.childIds] }); }}><Pencil aria-hidden="true" /></button>
                <button type="button" disabled={busy} aria-label={`Remove relationship with ${name(id)}: ${labelFor(relation)}`} title="Remove relationship" onClick={() => { setDraft(null); setError(''); setRemoving({ relationshipId: relation.id, relatedPersonId: id }); }}><X aria-hidden="true" /></button>
              </span>}
            </div>)}
          </div>
        </li>)}</ul> : <p className="relationship-empty">No {group.title.toLowerCase()} added.</p>}
      </fieldset>)}
    </div>
    {!readOnly && removing && <div ref={removalPrompt} tabIndex={-1} className="relationship-confirm" role="group" aria-label="Remove relationship">
      <div className="relationship-confirm-heading"><Trash2 aria-hidden="true" /><h4>Remove relationship?</h4></div>
      <p>Remove the connection with <strong>{name(removing.relatedPersonId)}</strong>?</p>
      <p className="relationship-confirm-note">Both people and their other connections stay in the tree.</p>
      <div className="relationship-confirm-actions"><button type="button" className="control-button relationship-confirm-remove" disabled={busy} onClick={() => void commit({ removeConnection: { ...removing, personId } })}>{busy ? 'Removing…' : 'Confirm removal'}</button><button type="button" className="control-button" disabled={busy} onClick={() => setRemoving(null)}>Cancel</button></div>
    </div>}
    {!readOnly && !draft && <fieldset className="person-details-group relationship-create" disabled={busy}><legend>Add relationship</legend>
      <div className="relationship-first-person"><span className="relationship-person-caption">First person · Current person</span><div><UserRound aria-hidden="true" /><strong>{name(personId)}</strong></div><span className="relationship-role-label">{firstRole}</span></div>
      <div className="relationship-fields">
        <label>Relationship type<SearchableSelect aria-label="Relationship type" value={quickKind.value} onChange={event => setKindValue(event.target.value)}>{kinds.map(kind => <option value={kind.value} key={kind.value}>{kind.label}</option>)}</SearchableSelect></label>
        {hierarchy && <button type="button" className="control-button relationship-swap-roles" aria-label={`Swap ${adultRole.toLowerCase()} and ${childRole.toLowerCase()} roles`} onClick={() => setFirstIsChild(current => !current)}><ArrowDownUp aria-hidden="true" /><span>Swap roles</span></button>}
        <label>Second person · {secondRole}<SearchableSelect aria-label="Person to relate" value={relatedPersonId} onChange={event => setRelatedPersonId(event.target.value)}><option value="">Choose a person…</option>{data.filter(person => person.id !== personId).map(person => <option value={person.id} key={person.id}>{getDisplayName(person)}</option>)}</SearchableSelect></label>
      </div>
      {hierarchy && <p className="relationship-hint" role="status">{name(personId)}: {firstRole.toLowerCase()}. {relatedPersonId ? name(relatedPersonId) : 'Second person'}: {secondRole.toLowerCase()}.</p>}
      <div className="relationship-date-fields"><label>Start date<input value={startDate} maxLength={120} onChange={event => setStartDate(event.target.value)} placeholder="Optional" /></label><label>End date<input value={endDate} maxLength={120} onChange={event => setEndDate(event.target.value)} placeholder="Optional" /></label></div>
      <button type="button" className="control-button relationship-add-button" disabled={!data.some(person => person.id === relatedPersonId && person.id !== personId)} onClick={addRelationship}>Add relationship</button>
    </fieldset>}
    {!readOnly && draft && <fieldset ref={editForm} tabIndex={-1} className="person-details-group relationship-edit-form" disabled={busy}><legend>Edit relationship</legend>
      <label>Relationship type<SearchableSelect aria-label="Relationship type" value={selectedKind?.value || '__existing'} onChange={event => {
        const kind = kinds.find(kind => kind.value === event.target.value)!;
        setDraft(current => {
          const hierarchy = kind.type === 'parent_child' || kind.type === 'guardian';
          const currentHierarchy = current!.type === 'parent_child' || current!.type === 'guardian';
          if (hierarchy === currentHierarchy) return { ...current!, type: kind.type, subtype: kind.subtype };
          return { ...current!, type: kind.type, subtype: kind.subtype,
            personIds: hierarchy ? [current!.personIds[0] || personId] : [current!.personIds[0] || personId, current!.personIds[1] || ''],
            childIds: hierarchy ? current!.childIds.length ? current!.childIds : [''] : [] };
        });
      }}>
        {!selectedKind && <option value="__existing">{labelFor(draft)}</option>}
        {kinds.map(kind => <option key={kind.value} value={kind.value}>{kind.label}</option>)}
      </SearchableSelect></label>
      {participants('personIds', draft.type === 'partner' || draft.type === 'other' ? 'Participants' : draft.type === 'guardian' ? 'Guardians' : 'Parents', 2)}
      {(draft.type === 'parent_child' || draft.type === 'guardian') && participants('childIds', 'Children', 100)}
      <label>Start date<input maxLength={120} value={draft.startDate || ''} placeholder="Optional date or original text" onChange={e => setDraft({ ...draft, startDate: e.target.value })} /></label>
      <label>End date<input maxLength={120} value={draft.endDate || ''} placeholder="Optional date or original text" onChange={e => setDraft({ ...draft, endDate: e.target.value })} /></label>
      <div className="relationship-fact-actions"><button type="button" className="control-button" disabled={[...draft.personIds, ...draft.childIds].some(id => !id)} onClick={() => void commit({ draft })}>{busy ? 'Saving…' : 'Save relationship'}</button><button type="button" className="control-button" onClick={() => { setDraft(null); setError(''); }}>Cancel</button></div>
      <p className="relationship-hint">Custom relationship types are managed in Graph settings. Dates keep their original wording.</p>
    </fieldset>}
    {onManageTypes && <button type="button" className="control-button" onClick={onManageTypes}>{readOnly ? 'View relationship types' : 'Manage relationship types'}</button>}
    {error && <p className="create-person-error" role="alert">{error}</p>}
  </div>;
}
