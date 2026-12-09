import { expect, test } from 'bun:test';
import { researchMediaSchema } from '@gedflow/api/domain/research';
import { researchUploadError } from '../src/utils/research-content';

test('photo uploads accept 10 MiB and reject larger files and active formats', () => {
  expect(researchUploadError({ type: 'image/jpeg', size: 8 * 1024 * 1024 })).toBeUndefined();
  expect(researchUploadError({ type: 'image/png', size: 10 * 1024 * 1024 })).toBeUndefined();
  expect(researchUploadError({ type: 'image/png', size: 10 * 1024 * 1024 + 1 })).toContain('10 MiB');
  expect(researchUploadError({ type: 'image/svg+xml', size: 100 })).toBeDefined();
});

test('legacy PDFs survive validation while active inline document URLs are rejected', () => {
  const entry = { id: 'pdf', title: 'Geburtsurkunde', src: 'data:application/pdf;base64,JVBERi0xLjQ=', personIds: ['p1'] };
  expect(researchMediaSchema.parse(entry)).toEqual(entry);
  expect(researchMediaSchema.safeParse({ ...entry, src: 'data:text/html;base64,PGgxPg==' }).success).toBe(false);
  expect(researchUploadError({ type: 'application/pdf', size: 8 * 1024 * 1024 }, true)).toBeUndefined();
  expect(researchUploadError({ type: 'text/html', size: 100 }, true)).toBeUndefined();
});

test('document uploads accept arbitrary and unknown types while retaining the size limit', () => {
  for (const type of ['application/msword', 'application/zip', 'text/html', 'image/svg+xml', 'image/png', 'audio/mpeg', 'video/mp4', '']) {
    expect(researchUploadError({ type, size: 1024 }, true)).toBeUndefined();
  }
  expect(researchUploadError({ type: '', size: 10 * 1024 * 1024 + 1 }, true)).toContain('10 MiB');
});

test('arbitrary attachments preserve their bytes and original filename through validation and exports', () => {
  const entry = { id: 'file', title: 'Archiv', src: 'data:application/octet-stream;base64,UEsDBA==', fileName: 'Familienarchiv.zip', personIds: ['alice'] };
  expect(researchMediaSchema.parse(entry)).toEqual(entry);
  const data = [{ id: 'alice', data: { gender: 'F' as const }, rels: { parents: [], spouses: [], children: [] } }];
  const research = { notes: [], media: [entry] };
  expect(readResearchData(JSON.parse(JSON.stringify(createGedflowJson(data, { research }))))).toEqual(research);
  expect(readGedcomResearchData(createGedcom(data, { research })).media[0]).toEqual({ ...entry, personIds: ['I1'] });
  const html = renderToStaticMarkup(<ResearchDocuments data={data} research={research} onChange={() => {}} />);
  expect(html).toContain('download="Familienarchiv.zip"');
  expect(html).toContain('<span>Familienarchiv.zip</span>');
  expect(collectGalleryImages(data, research)).toHaveLength(0);
});

import { renderToStaticMarkup } from 'react-dom/server';
import { ResearchDocuments } from '../src/components/research-documents';
import { collectGalleryImages } from '../src/utils/research-content';

test('documents list PDFs with person links and exclude them from the photo gallery', () => {
  const research = { notes: [], media: [{ id: 'pdf', title: 'Geburtsurkunde', src: 'data:application/pdf;base64,JVBERi0xLjQ=', personIds: ['p1'] }] };
  const data = [{ id: 'p1', data: { gender: 'U' as const, label: 'Alex' }, rels: { parents: [], spouses: [], children: [] } }];
  const html = renderToStaticMarkup(<ResearchDocuments data={data} research={research} onChange={() => {}} onPersonSelect={() => {}} />);
  expect(html).toContain('Geburtsurkunde');
  expect(html).toContain('Alex im Stammbaum anzeigen');
  expect(html).toContain('download=');
  expect(html).toContain('Dokument hinzufügen');
  expect(collectGalleryImages(data, research)).toHaveLength(0);
  const readOnly = renderToStaticMarkup(<ResearchDocuments data={data} research={research} onChange={() => { throw Error('read only'); }} readOnly />);
  expect(readOnly).not.toContain('Dokument hinzufügen');
  expect(readOnly).not.toContain('Dokument entfernen');
});

import { createGedflowJson } from '../src/utils/gedflow-json';
import { createGedcom } from '../src/utils/gedcom-export';
import { readResearchData, readGedcomResearchData } from '@gedflow/api/domain/research';

test('PDF bytes and person links survive JSON and GEDCOM exports', () => {
  const data = [{ id: 'alice', data: { gender: 'F' as const }, rels: { parents: [], spouses: [], children: [] } }];
  const research = { notes: [], media: [{ id: 'pdf', title: 'Urkunde', src: 'data:application/pdf;base64,JVBERi0xLjQ=', personIds: ['alice'] }] };
  expect(readResearchData(JSON.parse(JSON.stringify(createGedflowJson(data, { research }))))).toEqual(research);
  expect(readGedcomResearchData(createGedcom(data, { research })).media[0]).toEqual({ ...research.media[0], personIds: ['I1'] });
});
