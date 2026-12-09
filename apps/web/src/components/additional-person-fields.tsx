import type { Dispatch, SetStateAction } from 'react';
import { personDraftValidationError, safePersonLink, type PersonDraft } from '../utils/person-draft';
import './additional-person-fields.css';

const eventLabels: Record<string, string> = { OCCU: 'Occupation', EDUC: 'Education', GRAD: 'Qualification / graduation',
  CHR: 'Christening', BURI: 'Burial', EMIG: 'Emigration', IMMI: 'Immigration', RETI: 'Retirement', EVEN: 'Other event' };

export function AdditionalPersonFields({ draft, setDraft, readOnly = false }: {
  draft: PersonDraft; setDraft: Dispatch<SetStateAction<PersonDraft>>; readOnly?: boolean;
}) {
  const names = draft.additionalNames || [], events = draft.additionalEvents || [], residences = draft.residences || [], links = draft.links || [];
  const error = personDraftValidationError(draft);
  function update<K extends 'additionalNames' | 'additionalEvents' | 'residences' | 'links'>(key: K, index: number, patch: object) {
    setDraft(current => ({ ...current, [key]: (current[key] || []).map((value, i) => i === index ? { ...value, ...patch } : value) }));
  }
  function remove(key: 'additionalNames' | 'additionalEvents' | 'residences' | 'links', index: number) {
    setDraft(current => ({ ...current, [key]: (current[key] || []).filter((_, i) => i !== index) }));
  }
  function updateResidenceCoordinate(index: number, axis: 'latitude' | 'longitude', text: string) {
    const value = text === '' ? null : Number(text);
    const limit = axis === 'latitude' ? 90 : 180;
    if (value !== null && (!Number.isFinite(value) || Math.abs(value) > limit)) return;
    setDraft(current => ({ ...current, residences: (current.residences || []).map((residence, i) => {
      if (i !== index) return residence;
      const location = residence.location && typeof residence.location === 'object' ? residence.location : {};
      return { ...residence, location: { ...location, [axis]: value } };
    }) }));
  }
  return <>
    <fieldset className="person-details-group extra-person-fields"><legend>Additional names</legend>
      {names.map((name, i) => <div className="extra-person-entry" key={i}>
        <label>Name {i + 1}<input readOnly={readOnly} maxLength={300} value={name.value} onChange={e => update('additionalNames', i, { value: e.target.value })} /></label>
        <label>Name type {i + 1}<input readOnly={readOnly} maxLength={100} value={name.type} placeholder="Birth, married, nickname…" onChange={e => update('additionalNames', i, { type: e.target.value })} /></label>
        {!readOnly && <button type="button" className="extra-person-remove" onClick={() => remove('additionalNames', i)}>Remove name {i + 1}</button>}
      </div>)}
      {!names.length && <p className="relationship-empty">No additional names.</p>}
      {!readOnly && <button type="button" className="control-button" disabled={names.length >= 100} onClick={() => setDraft(current => ({ ...current, additionalNames: [...(current.additionalNames || []), { value: '', type: 'aka' }] }))}>Add name</button>}
    </fieldset>
    <fieldset className="person-details-group extra-person-fields"><legend>Occupation, education and events</legend>
      {events.map((event, i) => <div className="extra-person-entry" key={i}>
        <label>Event type {i + 1}<select disabled={readOnly} value={event.type} onChange={e => update('additionalEvents', i, { type: e.target.value })}>
          {!eventLabels[event.type] && <option value={event.type}>{event.type}</option>}
          {Object.entries(eventLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select></label>
        <label>Description {i + 1}<input readOnly={readOnly} maxLength={2000} value={String(event.value || '')} onChange={e => update('additionalEvents', i, { value: e.target.value })} /></label>
        <label>Event date {i + 1}<input readOnly={readOnly} maxLength={120} value={String(event.date || '')} placeholder="Exact or original date text" onChange={e => update('additionalEvents', i, { date: e.target.value })} /></label>
        <label>Event place {i + 1}<input readOnly={readOnly} maxLength={500} value={String(event.place || '')} onChange={e => update('additionalEvents', i, { place: e.target.value })} /></label>
        {!readOnly && <button type="button" className="extra-person-remove" onClick={() => remove('additionalEvents', i)}>Remove event {i + 1}</button>}
      </div>)}
      {!events.length && <p className="relationship-empty">No additional events.</p>}
      {!readOnly && <button type="button" className="control-button" disabled={events.length >= 100} onClick={() => setDraft(current => ({ ...current, additionalEvents: [...(current.additionalEvents || []), { type: 'OCCU', value: '', date: '', place: '' }] }))}>Add occupation or event</button>}
    </fieldset>
    <fieldset className="person-details-group extra-person-fields"><legend>Residences</legend>
      {residences.map((residence, i) => <div className="extra-person-entry" key={i}>
        <label>Residence {i + 1}<input readOnly={readOnly} maxLength={500} value={String(residence.place || '')} onChange={e => update('residences', i, { place: e.target.value })} /></label>
        <label>Residence date {i + 1}<input readOnly={readOnly} maxLength={120} value={String(residence.date || '')} placeholder="Date or date range" onChange={e => update('residences', i, { date: e.target.value })} /></label>
        <details className="residence-coordinates"><summary>Map coordinates</summary><div>
          <label>Latitude<input readOnly={readOnly} aria-label={`Residence latitude ${i + 1}`} type="number" min="-90" max="90" step="any" placeholder="52.5200" value={coordinateValue(residence.location, 'latitude')} onChange={e => updateResidenceCoordinate(i, 'latitude', e.target.value)} /></label>
          <label>Longitude<input readOnly={readOnly} aria-label={`Residence longitude ${i + 1}`} type="number" min="-180" max="180" step="any" placeholder="13.4050" value={coordinateValue(residence.location, 'longitude')} onChange={e => updateResidenceCoordinate(i, 'longitude', e.target.value)} /></label>
        </div><small>Add both coordinates to show this residence on the map.</small></details>
        {!readOnly && <button type="button" className="extra-person-remove" onClick={() => remove('residences', i)}>Remove residence {i + 1}</button>}
      </div>)}
      {!residences.length && <p className="relationship-empty">No residences.</p>}
      {!readOnly && <button type="button" className="control-button" disabled={residences.length >= 100} onClick={() => setDraft(current => ({ ...current, residences: [...(current.residences || []), { place: '', date: '' }] }))}>Add residence</button>}
    </fieldset>
    <fieldset className="person-details-group extra-person-fields"><legend>Links</legend>
      {links.map((link, i) => <div className="extra-person-entry" key={i}>
        <label>Link label {i + 1}<input readOnly={readOnly} maxLength={300} value={link.label} onChange={e => update('links', i, { label: e.target.value })} /></label>
        <label>Link URL {i + 1}<input readOnly={readOnly} type="url" maxLength={2000} value={link.url} placeholder="https://…" aria-invalid={Boolean(link.url && !safePersonLink(link.url))} onChange={e => update('links', i, { url: e.target.value })} /></label>
        {safePersonLink(link.url) && <a href={safePersonLink(link.url)} target="_blank" rel="noopener noreferrer">Open {link.label || 'link'}</a>}
        {!readOnly && <button type="button" className="extra-person-remove" onClick={() => remove('links', i)}>Remove link {i + 1}</button>}
      </div>)}
      {!links.length && <p className="relationship-empty">No links.</p>}
      {!readOnly && <button type="button" className="control-button" disabled={links.length >= 100} onClick={() => setDraft(current => ({ ...current, links: [...(current.links || []), { label: '', url: '' }] }))}>Add link</button>}
    </fieldset>
    {error && <p className="create-person-error" role="alert">{error}</p>}
  </>;
}

function coordinateValue(location: unknown, axis: 'latitude' | 'longitude'): number | '' {
  if (!location || typeof location !== 'object') return '';
  const value = (location as Record<string, unknown>)[axis];
  return typeof value === 'number' && Number.isFinite(value) ? value : '';
}
