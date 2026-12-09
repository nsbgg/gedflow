/** Seed only in an isolated browser. Never overwrite an existing personal tree. */
export async function seedResearchMobileFixture() {
  await (await import('./research-place-popup.browser')).seedResearchPopupFixture();
  const storage = await import('../src/storage/guest-tree');
  const tree = (await storage.loadGuestTree())!;
  const title = 'FamiliengeschichteundErinnerungenausdemhistorischenFamilienarchiv'.repeat(3);
  const research = {
    media: [
      { id: 'qa-photo', title, src: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aLuoAAAAASUVORK5CYII=', date: '1920', personIds: ['qa-popup-0'], place: { name: title, lat: 51.76, lon: 19.46 } },
      { id: 'qa-document', title, src: 'data:application/octet-stream;base64,VGVzdA==', fileName: `${title}.docx`, personIds: ['qa-popup-0'], date: '1920' },
    ],
    notes: Array.from({ length: 10 }, (_, index) => ({ id: `qa-note-${index}`, title: index ? `Notiz ${index}: ${title}` : title, text: `${title}\n\nEine Familiengeschichte mit einer offenen Forschungsfrage.`, ...(index ? { parentId: `qa-note-${index - 1}` } : {}), personIds: ['qa-popup-0'], sources: [{ title, url: 'https://example.com/archive', citation: title }] })),
  };
  await storage.saveGuestTree(tree.data, tree.mainId, undefined, 'update_tree', tree.title, tree.relationshipTypes, research);
}

/** Geometry evidence; excludes intentionally scrollable content and decorative Leaflet panes. */
export function inspectResearchMobile() {
  const visible = (el: Element) => {
    const r = el.getBoundingClientRect(); const css = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && css.visibility !== 'hidden' && !el.closest('[hidden]');
  };
  const main = document.querySelector('main.research-page')!;
  const overflowing = [...main.querySelectorAll<HTMLElement>('*')].filter(el => visible(el) && !el.closest('.leaflet-pane'))
    .filter(el => { const r = el.getBoundingClientRect(); return r.left < -1 || r.right > innerWidth + 1; })
    .map(el => ({ tag: el.tagName, class: el.className, text: el.textContent?.slice(0, 60), width: Math.round(el.getBoundingClientRect().width) }));
  const smallTargets = [...document.querySelectorAll<HTMLElement>('main.research-page button, main.research-page a, main.research-page summary, dialog[open] button')]
    .filter(visible).filter(el => { const r = el.getBoundingClientRect(); return r.height < 43 || r.width < 43; })
    .map(el => ({ tag: el.tagName, class: el.className, label: el.getAttribute('aria-label') || el.textContent?.slice(0, 45), width: Math.round(el.getBoundingClientRect().width), height: Math.round(el.getBoundingClientRect().height) }));
  return { viewport: { width: innerWidth, height: innerHeight }, documentWidth: document.documentElement.scrollWidth, overflowing: overflowing.slice(0, 15), smallTargets: smallTargets.slice(0, 20) };
}

export async function checkResearchSelectPortal() {
  const { mountSearchableSelect } = await import('../src/components/searchable-select-dom');
  const host = document.createElement('div'); host.setAttribute('data-select-popup-root', '');
  const wrapper = document.createElement('div');
  const select = document.createElement('select'); select.setAttribute('aria-label', 'Person');
  select.add(new Option('Alle Personen', '')); select.add(new Option('Anna', 'anna'));
  wrapper.append(select); host.append(wrapper); document.body.append(host);
  const widget = mountSearchableSelect(select, wrapper);
  try {
    wrapper.querySelector('button')!.click();
    const popup = document.querySelector<HTMLElement>('.searchable-select-popup:not([hidden])')!;
    if (!host.contains(popup)) throw new Error('Fullscreen filter popup must remain inside its map frame');
    popup.querySelectorAll<HTMLElement>('[role=option]')[1]!.click();
    if (select.value !== 'anna') throw new Error('Hosted filter selection must still update value');
    const trigger = wrapper.querySelector('button')!;
    trigger.click();
    host.querySelector<HTMLElement>('.searchable-select-search')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));
    if (document.activeElement !== trigger) throw new Error('Tab must resume from the trigger before native focus advance');
    return ['Local filter popup host', 'Hosted selection', 'Tab resumes at trigger'];
  } finally { widget.destroy(); host.remove(); }
}

/** Run at 320/390/768 CSS pixels and landscape; no edits are saved. */
export async function checkResearchMobileViews() {
  [...document.querySelectorAll<HTMLButtonElement>('.research-entry-form button')].find(button => button.textContent?.trim() === 'Abbrechen')?.click();
  const results: string[] = [];
  const wait = () => new Promise(resolve => setTimeout(resolve, 350));
  const assertLayout = () => {
    const report = inspectResearchMobile();
    if (report.documentWidth > innerWidth + 1 || report.overflowing.length) throw new Error(`Overflow: ${JSON.stringify(report)}`);
    const small = report.smallTargets.filter(item => !item.label?.includes('Leaflet') && !item.label?.includes('OpenStreetMap') && item.class !== 'research-text-button');
    if (small.length) throw new Error(`Small touch targets: ${JSON.stringify(small)}`);
  };
  for (const [view, addLabel] of [['gallery', 'Foto hinzufügen'], ['documents', 'Dokument hinzufügen'], ['places', ''], ['timeline', ''], ['notes', 'Neue Notiz']]) {
    const link = [...document.querySelectorAll<HTMLAnchorElement>('.research-navigation a')].find(link => new URL(link.href).searchParams.get('view') === view)!;
    if (!link) throw new Error(`Missing navigation: ${view}`);
    link.click(); await wait(); assertLayout();
    if (view === 'gallery' || view === 'notes') {
      const person = document.querySelector<HTMLElement>('.research-person-link');
      const text = person && [...person.childNodes].find(node => node.nodeType === Node.TEXT_NODE);
      if (text) { const before = text.textContent; try { text.textContent = 'AlexandervonFamiliengeschichteundErinnerung'.repeat(6); assertLayout(); } finally { text.textContent = before; } }
    }
    if (addLabel) {
      [...document.querySelectorAll<HTMLButtonElement>('.research-workspace button')].find(button => button.textContent?.trim() === addLabel)!.click(); await wait(); assertLayout();
      const inputs = [...document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('.research-entry-form input:not([type=checkbox]):not([type=file]), .research-entry-form textarea')];
      if (inputs.some(input => parseFloat(getComputedStyle(input).fontSize) < 16)) throw new Error(`${view}: form text too small for mobile focus`);
      [...document.querySelectorAll<HTMLButtonElement>('.research-entry-form button')].find(button => button.textContent?.trim() === 'Abbrechen')!.click(); await wait();
    }
    if (view === 'gallery') {
      document.querySelector<HTMLButtonElement>('.research-photo-open')!.click(); await wait();
      const dialog = document.querySelector<HTMLDialogElement>('dialog[open]')!;
      const rect = dialog.getBoundingClientRect();
      if (rect.left < 0 || rect.right > innerWidth + 1 || dialog.scrollWidth > dialog.clientWidth + 1) throw new Error('Photo preview overflows');
      dialog.querySelector<HTMLButtonElement>('[aria-label="Foto schließen"]')!.click();
    }
    if (view === 'timeline') {
      const heading = document.querySelector('.research-timeline-control-heading')!;
      const count = heading.querySelector('strong')!; const before = count.textContent;
      try {
        count.textContent = '50000';
        const year = heading.querySelector('output')!.getBoundingClientRect(), counter = count.getBoundingClientRect();
        if (year.bottom > counter.top && year.right > counter.left) throw new Error('Timeline count overlaps year');
      } finally { count.textContent = before; }
    }
    results.push(`${view}: layout, touch targets${addLabel ? ', form' : ''}`);
  }
  return { width: innerWidth, height: innerHeight, results };
}

export async function checkResearchMobileMap(pinIndex = 0) {
  [...document.querySelectorAll<HTMLAnchorElement>('.research-navigation a')].find(link => new URL(link.href).searchParams.get('view') === 'places')!.click();
  await new Promise(resolve => setTimeout(resolve, 350));
  const frame = document.querySelector<HTMLElement>('.research-map-frame')!;
  frame.querySelector<HTMLElement>('.leaflet-popup-close-button')?.click();
  frame.querySelectorAll<HTMLElement>('.leaflet-marker-pane [role=button]')[pinIndex]!.click();
  await new Promise(resolve => setTimeout(resolve, 350));
  const popup = frame.querySelector<HTMLElement>('.leaflet-popup-content-wrapper')!;
  const mapRect = frame.getBoundingClientRect(), popupRect = popup.getBoundingClientRect();
  if (popupRect.left < mapRect.left - 1 || popupRect.right > mapRect.right + 1 || popupRect.top < mapRect.top - 1 || popupRect.bottom > mapRect.bottom + 1) throw new Error(`Popup clipped: ${JSON.stringify({ map: mapRect.toJSON(), popup: popupRect.toJSON() })}`);
  const close = frame.querySelector<HTMLElement>('.leaflet-popup-close-button')!.getBoundingClientRect();
  if (frame.querySelector('.research-map-actions')!.getBoundingClientRect().bottom > close.top) throw new Error('Toolbar overlaps popup close button');
  for (const button of frame.querySelectorAll<HTMLElement>('.research-popup-person-actions button, .research-location-pin')) {
    const r = button.getBoundingClientRect(); if (r.width < 44 || r.height < 44) throw new Error('Popup or pin touch target too small');
  }
  frame.scrollIntoView({ block: 'center' });
  return ['Popup fits map', 'Close separated from toolbar', '44px pin and popup targets'];
}

export async function checkResearchMobileDesign() {
  const nav = document.querySelector<HTMLElement>('.research-navigation')!;
  if (nav.scrollWidth > nav.clientWidth + 1) throw new Error('All research sections must fit without horizontal scrolling');
  if (nav.getBoundingClientRect().height > 132) throw new Error('Mobile navigation must fit in two compact rows');
  const links = [...nav.querySelectorAll<HTMLAnchorElement>('a')];
  const bounds = nav.getBoundingClientRect();
  for (const link of links) {
    const r = link.getBoundingClientRect();
    if (r.left < bounds.left + 1 || r.right > bounds.right - 1 || r.top < bounds.top || r.bottom > bounds.bottom) throw new Error('Every research section must be visible at once');
  }
  for (const link of links) {
    link.click(); await new Promise(resolve => setTimeout(resolve, 350));
    const r = link.getBoundingClientRect(), n = nav.getBoundingClientRect();
    if (r.left < n.left + 1 || r.right > n.right - 1) throw new Error('Selected section must stay fully visible');
    if (r.height < 44 || document.documentElement.scrollWidth > innerWidth + 1) throw new Error('Compact navigation must retain touch size and page width');
  }
  for (const span of document.querySelectorAll<HTMLElement>('.research-note-index button span')) {
    if (span.getBoundingClientRect().height > parseFloat(getComputedStyle(span).lineHeight) * 2 + 1) throw new Error('Mobile note index titles must stay compact');
  }
  return ['All five sections visible', 'No horizontal navigation scroll', '44px touch targets', 'Compact note index'];
}
