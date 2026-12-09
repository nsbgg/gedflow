import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { ResearchGallery } from '../src/components/research-gallery';
import { ResearchDocuments } from '../src/components/research-documents';
import type { ResearchData } from '@gedflow/api/domain/research';
import { researchDataSchema } from '@gedflow/api/domain/research';
import { collectGalleryImages } from '../src/utils/research-content';

/** Run via Vite in an isolated browser. Exercises real React events and FileReader. */
export async function checkResearchFileDrops() {
  const host = document.createElement('div');
  host.className = 'account-page research-page';
  document.body.append(host);
  const root = createRoot(host);
  const results: string[] = [];
  const assert = (condition: unknown, message: string) => { if (!condition) throw new Error(message); };
  const waitFor = async (check: () => boolean, message: string) => {
    const deadline = Date.now() + 3000;
    while (!check() && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 10));
    assert(check(), message);
  };
  const drop = (element: Element, files: File[]) => {
    const dataTransfer = new DataTransfer();
    files.forEach(file => dataTransfer.items.add(file));
    flushSync(() => element.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer })));
  };
  try {
    for (const kind of ['photo', 'document'] as const) {
      let saved: ResearchData | undefined;
      let finishSave: (() => void) | undefined;
      const Component = kind === 'photo' ? ResearchGallery : ResearchDocuments;
      const file = kind === 'photo'
        ? new File([Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aLuoAAAAASUVORK5CYII='), c => c.charCodeAt(0))], 'Familienfoto.png', { type: 'image/png' })
        : new File(['%PDF-1.4\n%%EOF'], 'Geburtsurkunde.pdf', { type: 'application/pdf' });
      const render = (readOnly = false) => flushSync(() => root.render(<Component key={`${kind}:${readOnly}`} data={[]} research={{ notes: [], media: [] }} readOnly={readOnly} onChange={next => { saved = next; return new Promise<void>(resolve => { finishSave = resolve; }); }} />));
      render();
      const section = host.querySelector('section')!;
      const empty = host.querySelector(kind === 'photo' ? '.research-gallery-empty' : '.research-documents-empty')!;
      const dragData = new DataTransfer(); dragData.items.add(file);
      const drag = (target: Element, type: string) => flushSync(() => target.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: dragData })));
      drag(section, 'dragenter');
      await waitFor(() => section.getAttribute('data-file-drag') === 'true', `${kind}: entering area enables highlight`);
      drag(empty, 'dragenter'); drag(empty, 'dragleave');
      assert(section.getAttribute('data-file-drag') === 'true', `${kind}: nested drag must keep highlight`);
      drag(section, 'dragleave');
      await waitFor(() => !section.hasAttribute('data-file-drag'), `${kind}: leaving area clears highlight`);
      drop(empty, [file]);
      await waitFor(() => Boolean(host.querySelector('form')), `${kind}: dropping on empty state must open form`);
      await waitFor(() => !(host.querySelector('button[type=submit]') as HTMLButtonElement).disabled, `${kind}: file read must finish`);
      assert((host.querySelector('input[maxlength="300"]') as HTMLInputElement).value === file.name.replace(/\.[^.]+$/, ''), `${kind}: title comes from file`);
      assert(!saved, `${kind}: drop must not auto-save`);
      await waitFor(() => document.activeElement === host.querySelector('input[maxlength="300"]'), `${kind}: title receives focus`);
      // Replacing a file in an open form keeps the edited metadata.
      drop(section, [new File(['replacement'], `Replacement.${kind === 'photo' ? 'png' : 'pdf'}`, { type: file.type })]);
      await waitFor(() => !(host.querySelector('button[type=submit]') as HTMLButtonElement).disabled, `${kind}: replacement read must finish`);
      host.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      await waitFor(() => Boolean(saved), `${kind}: dropped file can be saved`);
      assert(saved!.media[0]?.title === file.name.replace(/\.[^.]+$/, ''), `${kind}: replacement preserves title`);
      // Saving is pending: a further drop cannot change the draft or show a validation error.
      drop(section, [new File(['bad'], 'blocked.html', { type: 'text/html' })]);
      assert(!host.querySelector('[role=alert]'), `${kind}: drops while saving must be ignored`);
      finishSave!();
      await waitFor(() => !host.querySelector('form'), `${kind}: save completes`);
      results.push(`${kind}: drag highlight, empty-state drop, focus, replacement, save, busy guard`);

      // Remount fresh so invalid input cannot hide behind an existing draft.
      flushSync(() => root.render(null)); render();
      if (kind === 'photo') {
        drop(host.querySelector('section')!, [new File(['html'], 'unsafe.html', { type: 'text/html' })]);
        await waitFor(() => Boolean(host.querySelector('[role=alert]')), `${kind}: unsafe formats need error`);
        assert(!host.querySelector('form'), `${kind}: invalid file must not create draft`);
      }
      drop(host.querySelector('section')!, [file, file]);
      await waitFor(() => host.querySelector('[role=alert]')?.textContent?.includes('eine Datei') === true, `${kind}: multiple files must not be silently lost`);
      drop(host.querySelector('section')!, [new File([new Uint8Array(10 * 1024 * 1024 + 1)], file.name, { type: file.type })]);
      await waitFor(() => host.querySelector('[role=alert]')?.textContent?.includes('10 MiB') === true, `${kind}: oversize drop must be rejected`);
      render(true);
      drop(host.querySelector('section')!, [file]);
      await new Promise(resolve => setTimeout(resolve, 30));
      assert(!host.querySelector('form'), `${kind}: read-only drops cannot edit`);
      assert(!host.textContent?.includes('hierher ziehen'), `${kind}: read-only must not advertise upload`);
      results.push(`${kind}: multiple, oversized, read-only${kind === 'photo' ? ', invalid format' : ''}`);
    }
    return results;
  } finally { flushSync(() => root.unmount()); host.remove(); }
}

/** Both chooser and drop must preserve arbitrary bytes without rendering active content. */
export async function checkResearchAttachmentTypes() {
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  const waitFor = async (check: () => boolean, message: string) => {
    const deadline = Date.now() + 3000;
    while (!check() && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 10));
    if (!check()) throw new Error(message);
  };
  const files = [
    new File([new Uint8Array([80, 75, 0, 127, 128, 255])], 'Archiv.zip', { type: 'application/zip' }),
    new File(['Word data'], 'Brief.docx', { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' }),
    new File(['<script>window.attachmentExecuted=true</script>'], 'Quelle.html', { type: 'text/html' }),
    new File(['<svg onload="window.attachmentExecuted=true"></svg>'], 'Zeichnung.svg', { type: 'image/svg+xml' }),
    new File(['image bytes'], 'Scan.png', { type: 'image/png' }),
    new File(['unknown bytes'], 'Ohne-Endung'),
    new File([], 'Leer.txt', { type: 'text/plain' }),
  ];
  try {
    for (const [index, file] of files.entries()) {
      let saved: ResearchData | undefined;
      flushSync(() => root.render(<ResearchDocuments key={index} data={[]} research={{ notes: [], media: [] }} onChange={next => { saved = researchDataSchema.parse(next); }} />));
      const transfer = new DataTransfer(); transfer.items.add(file);
      if (index % 2 === 0) {
        flushSync(() => host.querySelector('section')!.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: transfer })));
      } else {
        flushSync(() => (host.querySelector('header button') as HTMLButtonElement).click());
        const input = host.querySelector('input[type=file]') as HTMLInputElement;
        if (input.hasAttribute('accept')) throw new Error('File chooser must accept all types');
        input.files = transfer.files;
        flushSync(() => input.dispatchEvent(new Event('change', { bubbles: true })));
      }
      await waitFor(() => Boolean(host.querySelector('form')) && !(host.querySelector('button[type=submit]') as HTMLButtonElement).disabled, `${file.name}: file must load`);
      host.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      await waitFor(() => Boolean(saved), `${file.name}: file must save`);
      const entry = saved!.media[0]!;
      if (entry.fileName !== file.name) throw new Error(`${file.name}: filename changed`);
      if (!entry.src.startsWith('data:application/octet-stream;base64,')) throw new Error(`${file.name}: file must remain download-only`);
      const decoded = atob(entry.src.split(',')[1]!);
      const original = new Uint8Array(await file.arrayBuffer());
      if (decoded.length !== original.length || original.some((byte, position) => byte !== decoded.charCodeAt(position))) throw new Error(`${file.name}: bytes changed`);
      if (collectGalleryImages([], saved!).length) throw new Error(`${file.name}: attachment leaked into photo gallery`);
      flushSync(() => root.render(<ResearchDocuments key={`saved-${index}`} data={[]} research={saved!} onChange={() => {}} />));
      if (host.querySelector('a[download]')?.getAttribute('download') !== file.name) throw new Error(`${file.name}: download filename changed`);
      if (host.querySelector('iframe, object, embed, script, img')) throw new Error(`${file.name}: document content rendered inline`);
    }
    return files.map(file => `${file.name}: uploaded, saved, byte-preserving download`);
  } finally { flushSync(() => root.unmount()); host.remove(); }
}
