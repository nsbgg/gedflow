import { useMemo } from 'react';
import { UserRound } from 'lucide-react';
import type { Data } from '../types/data';
import { getMissingPlaceReferences, type MissingPlaceReference } from '../utils/research-geocoding';
import { getDisplayName } from '../utils/chart-data';
import { formatGenealogyDate } from '../utils/date-format';

const labels = { birth: 'Geburt', death: 'Tod', residence: 'Wohnort', event: 'Ereignis', image: 'Foto' };

export function ResearchPlaceReferences({ data, place, onPersonSelect }: { data: Data; place: string; onPersonSelect?: (id: string) => void }) {
  const people = useMemo(() => {
    const groups = new Map<string, { person: Data[number]; references: MissingPlaceReference[] }>();
    const byId = new Map(data.map(person => [person.id, person]));
    for (const reference of getMissingPlaceReferences(data, place)) {
      const person = byId.get(reference.personId); if (!person) continue;
      const group = groups.get(person.id) || { person, references: [] };
      group.references.push(reference); groups.set(person.id, group);
    }
    return [...groups.values()];
  }, [data, place]);
  if (!people.length) return null;
  const rows = (items: typeof people) => <ul>{items.map(({ person, references }) => <li key={person.id}>
    {onPersonSelect ? <button type="button" className="research-place-person" aria-label={`${getDisplayName(person)} im Stammbaum anzeigen`} onClick={() => onPersonSelect(person.id)}><UserRound size={12} aria-hidden="true" />{getDisplayName(person)}</button> : <span className="research-place-person"><UserRound size={12} aria-hidden="true" />{getDisplayName(person)}</span>}
    <span className="research-place-reference-dates">{references.map(reference => <span key={reference.id}>{reference.kind === 'event' ? reference.title : labels[reference.kind]} · {reference.date ? formatGenealogyDate(reference.date) : 'Datum unbekannt'}</span>)}</span>
  </li>)}</ul>;
  return <div className="research-place-references" aria-label="Betroffene Personen und Ereignisse">
    {rows(people.slice(0, 2))}
    {people.length > 2 && <details><summary>{people.length === 3 ? 'Eine weitere Person' : `Weitere ${people.length - 2} Personen`}</summary>{rows(people.slice(2))}</details>}
  </div>;
}
