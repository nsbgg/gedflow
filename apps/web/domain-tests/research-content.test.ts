import { expect, test } from 'bun:test';
import { collectGalleryImages, deleteNotebookEntry, editableGalleryMedia, notebookOutline, notebookParentError, prepareNotebookEntry, safeResearchImage, safeResearchLink } from '../src/utils/research-content';
import { researchDataSchema } from '@gedflow/api/domain/research';

const notes = [
  { id: 'root', title: 'Family archive', text: '', personIds: [], sources: [] },
  { id: 'child', title: 'Letters', text: 'Original letter', parentId: 'root', personIds: ['p1'], sources: [] },
  { id: 'grandchild', title: 'Transcript', text: 'Unmodified text', parentId: 'child', personIds: [], sources: [] },
];

test('notebook prevents a parent being moved into its own descendants', () => {
  expect(notebookParentError(notes, 'root', 'grandchild')).toBe('A note cannot be placed inside itself or one of its subnotes.');
  expect(notebookParentError(notes, 'child', 'child')).toBe('A note cannot be placed inside itself or one of its subnotes.');
  expect(notebookParentError(notes, 'grandchild', 'root')).toBeUndefined();
  expect(notebookParentError(notes, 'child', 'missing')).toBe('Choose an existing parent note.');
});

test('deleting a notebook entry preserves its subnotes at the deleted entry’s parent', () => {
  const result = deleteNotebookEntry(notes, 'child');
  expect(result).toHaveLength(2);
  expect(result.find(note => note.id === 'grandchild')).toEqual({ ...notes[2], parentId: 'root' });
  expect(notes[2]?.parentId).toBe('child');
  expect(deleteNotebookEntry(notes, 'root').find(note => note.id === 'child')?.parentId).toBeUndefined();
});

test('gallery accepts only safe raster image sources and rejects active documents', () => {
  expect(safeResearchImage('data:image/png;base64,iVBORw0KGgo=')).toBe('data:image/png;base64,iVBORw0KGgo=');
  expect(safeResearchImage('https://example.org/family.jpg')).toBe('https://example.org/family.jpg');
  expect(safeResearchImage('javascript:alert(1)')).toBeUndefined();
  expect(safeResearchImage('data:image/svg+xml;base64,PHN2Zz4=')).toBeUndefined();
  expect(safeResearchImage('file:///C:/Users/private.jpg')).toBeUndefined();
  expect(safeResearchImage('data:text/html;base64,PGgxPg==')).toBeUndefined();
});

test('gallery includes existing person images without losing their person links', () => {
  const images = collectGalleryImages([{ id: 'p1', data: { gender: 'U', label: 'Alex', images: [{ id: 'photo', src: 'data:image/png;base64,iVBORw0KGgo=', name: 'Portrait' }, { src: 'javascript:alert(1)' }] }, rels: { parents: [], spouses: [], children: [] } }], { notes: [], media: [{ id: 'new', src: 'data:image/jpeg;base64,/9j/', title: 'Wedding', personIds: ['p1'] }] });
  expect(images).toHaveLength(2);
  expect(images[0]).toMatchObject({ title: 'Portrait', personIds: ['p1'], editable: false });
  expect(images[1]).toMatchObject({ title: 'Wedding', editable: true });
});

test('clearing an optional source link saves a citation without an empty invalid URL', () => {
  expect(prepareNotebookEntry({ id: 'n', title: ' Letters ', text: 'Original words', personIds: [], sources: [{ title: ' Register ', url: '  ', citation: 'Page 7' }] })).toEqual({
    id: 'n', title: 'Letters', text: 'Original words', personIds: [], sources: [{ title: 'Register', citation: 'Page 7' }],
  });
  expect(safeResearchLink('https://user:password@example.org/archive')).toBeUndefined();
  expect(safeResearchLink('javascript:alert(1)')).toBeUndefined();
});

test('notebook navigation handles the supported 5000-note nesting depth without a call stack overflow', () => {
  const nested = Array.from({ length: 5000 }, (_, index) => ({ id: `n${index}`, title: `Note ${index}`, text: '', personIds: [], sources: [], ...(index ? { parentId: `n${index - 1}` } : {}) }));
  const outline = notebookOutline(nested);
  expect(outline).toHaveLength(5000);
  expect(outline[4999]).toMatchObject({ note: { id: 'n4999' }, depth: 4999 });
});

test('editing a gallery photo saves only canonical fields so the next save sees matching research', () => {
  const media = { id: 'm', src: 'data:image/png;base64,AAAA', title: 'Family home', personIds: ['p1'], date: '1920', place: { name: 'Berlin', lat: 52.52, lon: 13.405 } };
  const image = collectGalleryImages([], { notes: [], media: [media] })[0]!;
  const edited = { ...editableGalleryMedia(image), title: 'Renamed family home' };
  expect(edited).toEqual({ ...media, title: 'Renamed family home' });
  const next = { notes: [], media: [edited] };
  const stored = researchDataSchema.parse(next);
  expect(JSON.stringify(stored)).toBe(JSON.stringify(next));
  const editedAgain = { ...editableGalleryMedia(collectGalleryImages([], stored)[0]!), title: 'Second edit' };
  expect(researchDataSchema.parse({ notes: [], media: [editedAgain] }).media[0]?.title).toBe('Second edit');
});
