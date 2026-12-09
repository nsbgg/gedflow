import { expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { ResearchGallery } from '../src/components/research-gallery';
import { ResearchNotebook } from '../src/components/research-notebook';

const data = [{ id: 'p1', data: { gender: 'U' as const, label: 'Alex' }, rels: { parents: [], spouses: [], children: [] } }];
const research = {
  notes: [
    { id: 'root', title: 'Family letters', text: 'Original words <script>alert(1)</script>', personIds: ['p1'], sources: [{ title: 'Archive', citation: 'Box 12', url: 'https://example.org/archive' }] },
    { id: 'child', title: 'Transcript', text: 'Letter from 1920', parentId: 'root', personIds: [], sources: [] },
  ],
  media: [{ id: 'photo', title: 'Wedding photograph', src: 'data:image/png;base64,iVBORw0KGgo=', personIds: ['p1'], date: '1920', place: { name: 'Berlin', lat: 52.52, lon: 13.405 } }],
};

test('gallery presents existing images, people and geographic context', () => {
  const html = renderToStaticMarkup(<ResearchGallery data={data} research={research} onChange={() => {}} onPersonSelect={() => {}} />);
  expect(html).toContain('Wedding photograph');
  expect(html).toContain('Berlin');
  expect(html).toContain('1920');
  expect(html).toContain('Alex im Stammbaum anzeigen');
  expect(html).toContain('Foto hinzufügen');
  expect(html).toContain('Foto öffnen: Wedding photograph');
});

test('notebook exposes linked source citations and nested notes as escaped text', () => {
  const html = renderToStaticMarkup(<ResearchNotebook data={data} research={research} onChange={() => {}} onPersonSelect={() => {}} />);
  expect(html).toContain('Family letters');
  expect(html).toContain('Transcript');
  expect(html).toContain('Box 12');
  expect(html).toContain('href="https://example.org/archive"');
  expect(html).toContain('&lt;script&gt;');
  expect(html).not.toContain('<script>');
  expect(html).toContain('Alex im Stammbaum anzeigen');
});

test('read-only gallery and notebook expose no editing actions', () => {
  const gallery = renderToStaticMarkup(<ResearchGallery data={data} research={research} onChange={() => { throw new Error('must not save'); }} readOnly />);
  const notebook = renderToStaticMarkup(<ResearchNotebook data={data} research={research} onChange={() => { throw new Error('must not save'); }} readOnly />);
  expect(gallery).not.toContain('Foto hinzufügen');
  expect(gallery).not.toContain('Foto bearbeiten');
  expect(notebook).not.toContain('Neue Notiz');
  expect(notebook).not.toContain('Notiz bearbeiten');
  expect(notebook).not.toContain('Notiz entfernen');
});

test('unsafe source URLs stay readable as citations without links', () => {
  const html = renderToStaticMarkup(<ResearchNotebook data={[]} research={{ notes: [{ id: 'n', title: 'Untrusted source', text: 'Preserved', personIds: [], sources: [{ title: 'Source name', url: 'javascript:alert(1)' }] }], media: [] }} onChange={() => {}} />);
  expect(html).toContain('Source name');
  expect(html).not.toContain('href="javascript:');
});
