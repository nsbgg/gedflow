/** Run after opening the QA map marker in an isolated browser. Checks the rendered Leaflet popup. */
export function checkResearchPlacePopup() {
  const popup = document.querySelector('.research-pin-popup');
  const assert = (condition: unknown, message: string) => { if (!condition) throw new Error(message); };
  assert(popup, 'Open the QA map popup first');
  const cards = popup!.querySelectorAll('section');
  assert(cards.length === 5, 'Each of the five people needs a separate card');
  const first = cards[0]!;
  assert(first.querySelector('header')?.textContent?.includes('Aloisius Kranich'), 'Person name and status need a distinct header');
  assert((first.textContent?.match(/1800/g) || []).length === 1, 'Birth date must not be repeated');
  assert(first.querySelector('dt')?.textContent === 'Geboren', 'Vital records need distinct labels');
  assert(first.textContent?.includes('An diesem Ort'), 'Current location should be identified without repeating the full heading');
  assert(first.textContent?.includes('Krasne, Oblast Odessa (Ukraine)'), 'Alternative place names must remain available');
  assert(!popup!.querySelector('script') && popup!.textContent?.includes('<script>Bob'), 'Imported content must remain escaped text');
  assert(first.querySelector('button[aria-label="Aloisius Kranich im Stammbaum anzeigen"]'), 'Open-person action must identify the right person');
  assert(cards[4]?.textContent?.includes('Geboren') && cards[4]?.textContent?.includes('Datum unbekannt') && cards[4]?.textContent?.includes('An diesem Ort'), 'A coordinate-only birth still needs its event type and unknown date');
  const content = (document.querySelector('.research-map-popup .research-popup-people') || document.querySelector('.research-map-popup .leaflet-popup-content')) as HTMLElement;
  const wrapper = document.querySelector('.research-map-popup .leaflet-popup-content-wrapper') as HTMLElement;
  const style = getComputedStyle(content);
  const close = document.querySelector('.research-map-popup .leaflet-popup-close-button') as HTMLElement;
  assert(close.getBoundingClientRect().bottom + 4 <= content.getBoundingClientRect().top, 'Close button must stay above the scrollbar');
  assert(content.scrollHeight > content.clientHeight, 'Long person collections must scroll');
  assert(content.scrollWidth <= content.clientWidth + 1, 'Popup must not overflow horizontally');
  assert(parseFloat(style.marginRight) <= 8 && parseFloat(style.paddingRight) >= 10, 'Scrollbar needs a small outer inset and readable text spacing');
  assert(wrapper.getBoundingClientRect().right - content.getBoundingClientRect().right <= 10, 'Scrollbar must stay close to the right card edge');
  return ['Separate person cards', 'Birth/death labels', 'No duplicate birth date', 'Place aliases preserved', 'Escaped imported text', 'Named person action', 'Vertical scrolling', 'Right scrollbar spacing', 'Close button separated from scrollbar'];
}

export async function seedResearchPopupFixture() {
  const storage = await import('../src/storage/guest-tree');
  const current = await storage.loadGuestTree();
  if (current) {
    if (current.title === 'Karten-Popups prüfen' && current.data[0]?.id === 'qa-popup-0') return;
    throw new Error('Use an isolated browser context; existing user data was preserved.');
  }
  (await import('../src/utils/research-map-preferences')).saveMapConsentCookie('allowed');
  const data: import('../src/types/data').Data = Array.from({ length: 5 }, (_, index) => ({ id: `qa-popup-${index}`, data: index === 4
    ? { gender: 'U' as const, label: 'Nur Koordinaten', birthLocation: { latitude: 51.76, longitude: 19.46 } }
    : { gender: 'U' as const, label: index === 0 ? 'Aloisius Kranich' : index === 1 ? '<script>Bob</script>' : `Person ${index}`,
      birthday: index === 0 ? '1800' : String(1850 + index), birthPlace: 'Litzmannstadt, Lodz, Polen', birthLocation: { latitude: 51.76, longitude: 19.46 },
      deathDate: '31.12.1900', deathPlace: 'Krasna, Akkerman, Bessarabien | Krasne, Oblast Odessa (Ukraine)', deathLocation: { latitude: 46.12, longitude: 29.24 } },
    rels: { parents: [], spouses: [], children: [] },
  }));
  data.push({ id: 'qa-popup-short', data: { gender: 'U', label: 'Kurz', birthPlace: 'auf See', birthLocation: { latitude: 54, longitude: 10 } }, rels: { parents: [], spouses: [], children: [] } });
  await storage.saveGuestTree(data, 'qa-popup-0', undefined, 'update_tree', 'Karten-Popups prüfen');
}

export function checkResearchPopupWidth() {
  const content = document.querySelector('.research-map-popup .leaflet-popup-content') as HTMLElement;
  if (!content) throw new Error('Open a person popup first.');
  const expected = Math.min(310, window.innerWidth - 76);
  const width = content.getBoundingClientRect().width;
  if (Math.abs(width - expected) > 1) throw new Error(`Popup content width ${width} differs from shared width ${expected}`);
  return { contentWidth: width, wrapperWidth: content.parentElement!.getBoundingClientRect().width };
}

export async function checkResearchPersonHighlight() {
  const popup = document.querySelector('.research-pin-popup');
  if (!popup) throw new Error('Open the QA map popup first.');
  const toggle = popup.querySelector<HTMLButtonElement>('[data-highlight-person="qa-popup-0"]');
  if (!toggle) throw new Error('Person popup needs a highlight connections action');
  const frame = document.querySelector('.research-map-frame')!;
  const tilePane = frame.querySelector<HTMLElement>('.leaflet-map-pane')!;
  const before = tilePane.style.transform;
  const route = () => [...frame.querySelectorAll<SVGPathElement>('.research-journey-line')].find(path => path.dataset.personId === 'qa-popup-0')!;
  const other = () => [...frame.querySelectorAll<SVGPathElement>('.research-journey-line')].find(path => path.dataset.personId === 'qa-popup-1')!;
  const baseline = Number(route().getAttribute('stroke-width'));
  const waitFor = async (check: () => boolean, message: string) => {
    const deadline = Date.now() + 2000;
    while (!check() && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 10));
    if (!check()) throw new Error(message);
  };
  toggle.click();
  await waitFor(() => toggle.getAttribute('aria-pressed') === 'true', 'Highlight action must expose selected state');
  if (Number(route().getAttribute('stroke-width')) <= baseline || Number(other().getAttribute('stroke-opacity')) >= 1) throw new Error('Selected route must be stronger and other routes muted');
  if (document.querySelector('.research-pin-popup') !== popup || tilePane.style.transform !== before) throw new Error('Highlight must preserve open popup and map viewport');
  if (!document.querySelector('.research-highlight-status [role=status]')?.textContent?.includes('Aloisius Kranich')) throw new Error('Highlighted person must be named in the selection status');
  const arrows = [...frame.querySelectorAll<HTMLElement>('.research-path-arrow')];
  if (!arrows.some(arrow => Number(arrow.style.opacity) < 1) || !arrows.some(arrow => Number(arrow.style.opacity) === 1)) throw new Error('Direction arrows must follow the person highlight');
  if (popup.querySelector('[data-highlight-person="qa-popup-4"]')) throw new Error('A person with only one visible position must not offer a connection highlight');
  const second = popup.querySelector<HTMLButtonElement>('[data-highlight-person="qa-popup-1"]')!;
  second.click();
  await waitFor(() => second.getAttribute('aria-pressed') === 'true' && toggle.getAttribute('aria-pressed') === 'false', 'Switching person must replace the highlight');
  const clear = document.querySelector<HTMLButtonElement>('.research-highlight-clear');
  if (!clear) throw new Error('Highlight needs an explicit reset control');
  clear.click();
  await waitFor(() => !document.querySelector('.research-highlight-clear'), 'Reset must remove highlighted state');
  if (Number(route().getAttribute('stroke-width')) !== baseline || Number(other().getAttribute('stroke-opacity')) !== 1) throw new Error('Reset must restore all route styles');
  if (arrows.some(arrow => Number(arrow.style.opacity) !== 1)) throw new Error('Reset must restore direction arrows');
  return ['Highlight person', 'Dim other routes', 'Keep popup and viewport', 'Switch person', 'Reset highlight'];
}

export function checkResearchPopupIcons() {
  const first = document.querySelector('.research-popup-people section')!;
  if (!first) throw new Error('Open the QA map popup first.');
  const terms = [...first.querySelectorAll('dt')];
  if (terms.length !== 2 || terms.some(term => !term.querySelector('svg[aria-hidden="true"]'))) throw new Error('Birth and death need decorative icons');
  for (const [index, label] of ['Geboren', 'Gestorben'].entries()) {
    const term = terms[index]!;
    const hidden = term.querySelector<HTMLElement>('.research-visually-hidden');
    if (term.title !== label || hidden?.textContent !== label || hidden.getBoundingClientRect().width > 1) throw new Error('Vital icons need tooltips and visually hidden labels');
  }
  const actions = first.querySelector('.research-popup-person-actions');
  const buttons = [...(actions?.querySelectorAll('button') || [])];
  if (buttons.length !== 2) throw new Error('Each person needs the two icon actions grouped together');
  for (const button of buttons) {
    if (!button.querySelector('svg[aria-hidden="true"]') || button.textContent?.trim()) throw new Error('Actions must use icons without visible text');
    if (!button.getAttribute('aria-label') || !button.title) throw new Error('Icon actions need accessible names and tooltips');
    const bounds = button.getBoundingClientRect();
    if (bounds.width < 44 || bounds.height < 44) throw new Error('Icon actions need comfortable touch targets');
  }
  return ['Birth/death icons', 'Hidden vital labels', 'Icon-only actions', 'Action tooltips and names', '44px touch targets'];
}
