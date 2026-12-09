import { expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { ResearchMap } from '../src/components/research-map';
import { ResearchTimeline } from '../src/components/research-timeline';

const data = [{ id: 'alice', data: { gender: 'F' as const, label: 'Alice', birthday: '1900', birthPlace: 'Berlin', birthLocation: { latitude: 52.52, longitude: 13.405 } }, rels: { parents: [], spouses: [], children: [] } }];
const research = { notes: [], media: [] };

test('first map visit asks once in a map-area dialog and exposes separate map settings', () => {
  const html = renderToStaticMarkup(<ResearchMap data={data} research={research} />);
  expect(html).toContain('role="dialog"');
  expect(html).toContain('Karte laden?');
  expect(html).toContain('aria-label="Karteneinstellungen"');
  expect(html).toContain('data-map-theme="light"');
  expect(html).not.toContain('OpenStreetMap anzeigen');
});

test('places offers search, filters and persistent map consent without listing all people', () => {
  const html = renderToStaticMarkup(<ResearchMap data={data} research={research} onPersonSelect={() => {}} />);
  expect(html).toContain('Karte anzeigen');
  expect(html).toContain('OpenStreetMap');
  expect(html).toContain('Gespeicherte Orte durchsuchen');
  expect(html).toContain('Lebensstatus');
  expect(html).toContain('Nur Lebende');
  expect(html).toContain('Vollbild');
  expect(html).not.toContain('research-place-list');
  expect(html).not.toContain('aria-label="Show Alice in the tree"');
  expect(html).not.toContain('<img');
});

test('timeline has a labeled year slider below its place view and a helpful empty state', () => {
  const html = renderToStaticMarkup(<ResearchTimeline data={data} research={research} />);
  expect(html).toContain('aria-label="Jahr der Zeitansicht"');
  expect(html).toContain('type="range"');
  expect(html.indexOf('research-map-frame')).toBeLessThan(html.indexOf('type="range"'));
  expect(renderToStaticMarkup(<ResearchTimeline data={[]} research={research} />)).toContain('Ergänze ein Geburtsdatum');
});

test('timeline place list shows the latest recorded places before the oldest', () => {
  const people = [{ ...data[0]!, data: { ...data[0]!.data, birthday: '1750', birthPlace: 'Oldtown',
    residences: [{ place: 'Newtown', date: '1950' }, { place: 'Midtown', date: '1850' }] } }];
  const html = renderToStaticMarkup(<ResearchTimeline data={people} research={research} />);
  const list = html.slice(html.indexOf('class="research-place-list"'));
  expect(list.indexOf('Newtown')).toBeLessThan(list.indexOf('Midtown'));
  expect(list.indexOf('Midtown')).toBeLessThan(list.indexOf('Oldtown'));
});
