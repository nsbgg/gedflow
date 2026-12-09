import { useState } from 'react';
import type { ResearchData } from '@gedflow/api/domain/research';
import type { Data } from '../types/data';
import { getDisplayName } from '../utils/chart-data';
import { UserRound } from 'lucide-react';

export type ResearchContentProps = {
  data: Data;
  research: ResearchData;
  onChange: (next: ResearchData) => void | Promise<void>;
  readOnly?: boolean;
  onPersonSelect?: (id: string) => void;
};

export function ResearchPeople({ data, personIds, onPersonSelect }: { data: Data; personIds: string[]; onPersonSelect?: (id: string) => void }) {
  const people = personIds.flatMap(id => {
    const person = data.find(candidate => candidate.id === id);
    return person ? [person] : [];
  });
  if (!people.length) return null;
  return <ul className="research-person-links" aria-label="Verknüpfte Personen">{people.map(person => <li key={person.id}>
    {onPersonSelect ? <button type="button" className="research-person-link" aria-label={`${getDisplayName(person)} im Stammbaum anzeigen`} onClick={() => onPersonSelect(person.id)}><UserRound size={13} aria-hidden="true" />{getDisplayName(person)}</button> : <span>{getDisplayName(person)}</span>}
  </li>)}</ul>;
}

export function ResearchPeoplePicker({ data, value, onChange }: { data: Data; value: string[]; onChange: (ids: string[]) => void }) {
  const [query, setQuery] = useState('');
  const people = data.filter(person => getDisplayName(person).toLocaleLowerCase().includes(query.toLocaleLowerCase()));
  return <details className="research-people-picker"><summary>Personen zuordnen{value.length ? ` (${value.length})` : ''}</summary>
    <label>Person suchen<input type="search" value={query} onChange={event => setQuery(event.target.value)} placeholder="Name eingeben" /></label>
    <div className="research-people-options">{people.map(person => <label key={person.id}><input type="checkbox" checked={value.includes(person.id)} onChange={event => onChange(event.target.checked ? [...value, person.id] : value.filter(id => id !== person.id))} /><span>{getDisplayName(person)}</span></label>)}
      {!people.length && <p className="research-empty">Keine passende Person gefunden.</p>}
    </div>
  </details>;
}
