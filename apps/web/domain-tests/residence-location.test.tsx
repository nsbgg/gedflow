import { expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { AdditionalPersonFields } from '../src/components/additional-person-fields';
import { emptyPersonDraft, applyPersonDraft } from '../src/utils/person-draft';
import { createGedflowJson, parseGedflowJson } from '../src/utils/gedflow-json';
import { collectResearchPlaces } from '../src/utils/research-geography';

test('residence coordinates have compact named controls with geographic limits and viewer protection', () => {
  const draft = { ...emptyPersonDraft(), residences: [{ place: 'Berlin', date: '1930', location: { latitude: 52.52, longitude: 13.405 } }] };
  const html = renderToStaticMarkup(<AdditionalPersonFields draft={draft} setDraft={() => {}} />);
  expect(html).toContain('aria-label="Residence latitude 1"');
  expect(html).toContain('aria-label="Residence longitude 1"');
  expect(html).toContain('min="-90" max="90"');
  expect(html).toContain('min="-180" max="180"');
  expect(html).toContain('value="52.52"');
  expect(renderToStaticMarkup(<AdditionalPersonFields draft={draft} setDraft={() => {}} readOnly />)).toMatch(/readOnly=""[^>]+aria-label="Residence latitude 1"/);
});

test('saved residence coordinates survive person editing and GedFlow export and are used on the map', () => {
  const original = { id: 'alice', data: { gender: 'F' as const, label: 'Alice' }, rels: { parents: [], spouses: [], children: [] } };
  const changed = applyPersonDraft(original, { ...emptyPersonDraft(), name: 'Alice', gender: 'F', residences: [{ place: 'Berlin', date: '1930', location: { latitude: 52.52, longitude: 13.405 }, notes: ['Archive address'] }] });
  const restored = parseGedflowJson(createGedflowJson([changed]));
  expect(collectResearchPlaces(restored, { notes: [], media: [] }).map(point => [point.place, point.coordinates])).toEqual([['Berlin', [52.52, 13.405]]]);
  expect(restored[0]!.data.residences[0].notes).toEqual(['Archive address']);
});
