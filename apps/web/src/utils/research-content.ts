import type { ResearchData, ResearchMedia, ResearchNote } from '@gedflow/api/domain/research';
import type { Data } from '../types/data';

export const MAX_RESEARCH_IMAGE_BYTES = 10 * 1024 * 1024;
export const RESEARCH_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif'];

export function safeResearchDocument(value: string): string | undefined {
  return /^data:application\/(?:pdf|octet-stream);base64,[A-Za-z0-9+/]*=*$/.test(value) ? value : undefined;
}

export function researchUploadError(file: { type: string; size: number }, document = false): string | undefined {
  if (!document && !RESEARCH_IMAGE_TYPES.includes(file.type)) return 'Wähle ein Foto im Format PNG, JPEG, WebP, GIF oder AVIF.';
  if (file.size > MAX_RESEARCH_IMAGE_BYTES) return 'Wähle eine Datei mit höchstens 10 MiB.';
}

export function safeResearchLink(value: string): string | undefined {
  try {
    const url = new URL(value);
    return ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password ? url.href : undefined;
  } catch { return undefined; }
}

export function prepareNotebookEntry(note: ResearchNote): ResearchNote {
  return { ...note, title: note.title.trim(), sources: note.sources.map(({ url, ...source }) => ({
    ...source, title: source.title.trim(), ...(url?.trim() ? { url: url.trim() } : {}),
  })) };
}

/** Image elements never receive document URLs, SVG, local files or script schemes. */
export function safeResearchImage(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const src = value.trim();
  if (/^data:image\/(?:png|jpeg|webp|gif|avif);base64,[a-z\d+/=\s]+$/i.test(src)) return src;
  return safeResearchLink(src);
}

export function notebookParentError(notes: ResearchNote[], id: string, parentId?: string): string | undefined {
  const seen = new Set([id]);
  let next = parentId;
  while (next) {
    if (seen.has(next)) return 'A note cannot be placed inside itself or one of its subnotes.';
    seen.add(next);
    const parent = notes.find(note => note.id === next);
    if (!parent) return 'Choose an existing parent note.';
    next = parent.parentId;
  }
  return undefined;
}

/** Iterative traversal also renders deeply nested imported collections. */
export function notebookOutline(notes: ResearchNote[]): Array<{ note: ResearchNote; depth: number }> {
  const knownIds = new Set(notes.map(note => note.id));
  const children = new Map<string, ResearchNote[]>();
  const roots: ResearchNote[] = [];
  for (const note of notes) {
    if (!note.parentId || !knownIds.has(note.parentId)) roots.push(note);
    else {
      const siblings = children.get(note.parentId) || [];
      siblings.push(note); children.set(note.parentId, siblings);
    }
  }
  const result: Array<{ note: ResearchNote; depth: number }> = [];
  const visited = new Set<string>();
  const stack = [...notes].reverse().map(note => ({ note, depth: 0 }));
  stack.push(...[...roots].reverse().map(note => ({ note, depth: 0 })));
  while (stack.length) {
    const entry = stack.pop()!;
    if (visited.has(entry.note.id)) continue;
    visited.add(entry.note.id); result.push(entry);
    const descendants = children.get(entry.note.id) || [];
    for (let index = descendants.length - 1; index >= 0; index--) stack.push({ note: descendants[index]!, depth: entry.depth + 1 });
  }
  return result;
}

export function deleteNotebookEntry(notes: ResearchNote[], id: string): ResearchNote[] {
  const parentId = notes.find(note => note.id === id)?.parentId;
  return notes.filter(note => note.id !== id).map(note => {
    if (note.parentId !== id) return note;
    const { parentId: _old, ...entry } = note;
    return parentId ? { ...entry, parentId } : entry;
  });
}

export type GalleryImage = ResearchMedia & { editable: boolean; sourcePersonId?: string };

/** Editing never writes gallery-only presentation flags into a document. */
export function editableGalleryMedia(image: ResearchMedia): ResearchMedia {
  return { id: image.id, title: image.title, src: image.src, personIds: [...image.personIds],
    ...(image.date !== undefined ? { date: image.date } : {}), ...(image.place ? { place: { ...image.place } } : {}) };
}

export function collectGalleryImages(data: Data, research: ResearchData): GalleryImage[] {
  const peopleImages: GalleryImage[] = data.flatMap(person => {
    if (!Array.isArray(person.data.images)) return [];
    return person.data.images.flatMap((image: unknown, index: number) => {
      if (!image || typeof image !== 'object') return [];
      const value = image as Record<string, unknown>;
      const src = safeResearchImage(value.src || value.data);
      if (!src) return [];
      return [{ id: `person:${person.id}:${String(value.id || index)}`, src, title: String(value.name || 'Familienfoto'), personIds: [person.id], editable: false, sourcePersonId: person.id }];
    });
  });
  return [...peopleImages, ...research.media.flatMap(image => {
    const src = safeResearchImage(image.src);
    return src ? [{ ...image, src, editable: true }] : [];
  })];
}
