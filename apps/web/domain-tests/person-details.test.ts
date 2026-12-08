import { expect, test } from 'bun:test';
import { applyPersonDraft, emptyPersonDraft, getAdditionalPersonDetails, getDraftLifeStatus, getPersonLifeStatusDraft, getPersonEventDraft, personDraftValidationError } from '../src/utils/person-draft';
import { createGedflowJson, parseGedflowJson } from '../src/utils/gedflow-json';
import type { Datum } from '../src/types/data';
import { getPersonLifeStatus } from '@gedflow/api/domain/person-life-status';

test('editing names updates the primary name and preserves typed alternative names through JSON', () => {
  const person: Datum = { id: 'example', data: { gender: 'U', name: 'Old name',
    names: [{ value: 'Old name', type: 'birth', source: 'original' }, { value: 'Former alias', type: 'aka' }] },
    rels: { parents: [], spouses: [], children: [] } };
  const edited = applyPersonDraft(person, { ...emptyPersonDraft(), name: 'New name',
    additionalNames: [{ value: 'Other name', type: 'married', original: 'Preserved spelling' }] });
  const restored = parseGedflowJson(createGedflowJson([edited]))[0]!;
  expect(restored.data.names).toMatchObject([
    { value: 'New name', type: 'birth' },
    { value: 'Other name', type: 'married', original: 'Preserved spelling' },
  ]);
  expect(person.data.names[0].value).toBe('Old name');
});

test('person drafts persist all manual statuses and can return to automatic inference', () => {
  const person: Datum = { id: 'p', data: { gender: 'U', birthday: '01 JAN 2000', living: false }, rels: { parents: [], spouses: [], children: [] } };
  for (const lifeStatus of ['living', 'unknown', 'deceased'] as const) {
    const edited = applyPersonDraft(person, { ...emptyPersonDraft(), birthday: '01 JAN 2000', lifeStatus });
    expect(getPersonLifeStatus(edited)).toBe(lifeStatus);
    const restored = parseGedflowJson(createGedflowJson([edited]))[0]!;
    expect(getPersonLifeStatus(restored)).toBe(lifeStatus);
    const automatic = applyPersonDraft(restored, { ...emptyPersonDraft(), birthday: '01 JAN 2000', lifeStatus: 'automatic' });
    expect(automatic.data.lifeStatus).toBeUndefined();
    expect(automatic.data.living).toBeUndefined();
    expect(getPersonLifeStatus(automatic)).toBe('living');
  }
});

test('opening and renaming an automatic deceased person preserves raw-only death details', () => {
  const person: Datum = { id: 'p', data: { gender: 'U', birthday: '01 JAN 1980', deathDate: '01 JAN 2020', deathPlace: 'Berlin', deathLocation: { latitude: 52.5, longitude: 13.4 } }, rels: { parents: [], spouses: [], children: [] } };
  const death = getPersonEventDraft(person, 'DEAT');
  const draft = { ...emptyPersonDraft(), ...getPersonLifeStatusDraft(person), name: 'Renamed', birthday: '01 JAN 1980',
    deathDate: death.date, deathPlace: death.place, deathLocation: death.location };
  expect(getDraftLifeStatus(draft)).toBe('deceased');
  const edited = applyPersonDraft(person, draft);
  expect(edited.data).toMatchObject({ deathDate: '01 JAN 2020', deathPlace: 'Berlin', deathLocation: { latitude: 52.5, longitude: 13.4 } });
  expect(getPersonLifeStatus(edited)).toBe('deceased');
});

test('automatic preview follows editable burial events when they are added or removed', () => {
  const person: Datum = { id: 'p', data: { gender: 'U', birthday: '01 JAN 2000', events: [{ type: 'BURI' }] }, rels: { parents: [], spouses: [], children: [] } };
  const draft = { ...emptyPersonDraft(), ...getPersonLifeStatusDraft(person), ...getAdditionalPersonDetails(person), birthday: '01 JAN 2000' };
  const removed = { ...draft, additionalEvents: [] };
  expect(getDraftLifeStatus(removed)).toBe('living');
  expect(getPersonLifeStatus(applyPersonDraft(person, removed))).toBe('living');
  const added = { ...emptyPersonDraft(), birthday: '01 JAN 2000', additionalEvents: [{ type: 'BURI' }] };
  expect(getDraftLifeStatus(added)).toBe('deceased');
  expect(getPersonLifeStatus(applyPersonDraft({ ...person, data: { ...person.data, events: [] } }, added))).toBe('deceased');
});

test('clearing an automatically entered death date after saving restores the same automatic preview', () => {
  const person: Datum = { id: 'p', data: { gender: 'U', birthday: '01 JAN 2000', events: [] }, rels: { parents: [], spouses: [], children: [] } };
  const draft = { ...emptyPersonDraft(), ...getPersonLifeStatusDraft(person), birthday: '01 JAN 2000', deathDate: '01 JAN 2020' };
  const saved = applyPersonDraft(person, draft);
  const cleared = { ...draft, deathDate: '' };
  expect(getDraftLifeStatus(cleared)).toBe('living');
  expect(getPersonLifeStatus(applyPersonDraft(saved, cleared))).toBe('living');
});

test('links and qualifications survive JSON while executable URL schemes are rejected', () => {
  const person: Datum = { id: 'example', data: { gender: 'U', name: 'Example' }, rels: { parents: [], spouses: [], children: [] } };
  const draft = { ...emptyPersonDraft(), name: 'Example', links: [{ label: 'Archive', url: 'https://example.org/record' }],
    additionalEvents: [{ type: 'GRAD', value: 'Master of Arts', date: '1930', place: 'Berlin' }] };
  const restored = parseGedflowJson(createGedflowJson([applyPersonDraft(person, draft)]))[0]!;
  expect(restored.data.links).toEqual(draft.links);
  expect(restored.data.events).toContainEqual(draft.additionalEvents[0]);
  expect(() => applyPersonDraft(person, { ...draft, links: [{ label: 'Unsafe', url: 'javascript:alert(1)' }] })).toThrow('http');
  expect(() => applyPersonDraft(person, { ...draft, links: [{ label: 'Unsafe', url: 'data:text/html,test' }] })).toThrow('http');
});

test('opening imported optional links tolerates malformed records without rendering executable URLs', () => {
  const person: Datum = { id: 'example', data: { gender: 'U', links: [null, { label: 'Incomplete' }, { url: 123 }, 'https://example.org'] },
    rels: { parents: [], spouses: [], children: [] } };
  const draft = { ...emptyPersonDraft(), ...getAdditionalPersonDetails(person), name: 'Example' };
  expect(() => personDraftValidationError(draft)).not.toThrow();
  expect(draft.links).toContainEqual({ label: '', url: 'https://example.org' });
});

test('editing occupation, other events and residences preserves annotations and birth/death events', () => {
  const person: Datum = { id: 'example', data: { gender: 'U', name: 'Example',
    events: [{ type: 'BIRT', date: '1900', sources: ['birth-source'] }, { type: 'DEAT', date: '1980' },
      { type: 'OCCU', value: 'Old job', sources: ['job-source'] }, { type: 'EDUC', value: 'Old school' }],
    residences: [{ place: 'Berlin', date: '1920', notes: ['address-note'] }] },
    rels: { parents: [], spouses: [], children: [] } };
  const edited = applyPersonDraft(person, { ...emptyPersonDraft(), name: 'Example', birthday: '1900', deathDate: '1980',
    additionalEvents: [{ ...person.data.events[2], value: 'Teacher', date: '1930' }],
    residences: [{ ...person.data.residences[0], place: 'Hamburg' }] });
  const restored = parseGedflowJson(createGedflowJson([edited]))[0]!;
  expect(restored.data.events).toEqual(expect.arrayContaining([
    expect.objectContaining({ type: 'BIRT', date: '1900', sources: ['birth-source'] }),
    expect.objectContaining({ type: 'DEAT', date: '1980' }),
    expect.objectContaining({ type: 'OCCU', value: 'Teacher', date: '1930', sources: ['job-source'] }),
  ]));
  expect(restored.data.events.some((event: any) => event.type === 'EDUC')).toBe(false);
  expect(restored.data.residences).toContainEqual({ place: 'Hamburg', date: '1920', notes: ['address-note'] });
  expect(person.data.events[2].value).toBe('Old job');
});
