import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { ResearchPlaceResolution } from '../src/components/research-place-resolution';
import type { MapSearchResult } from '../src/utils/research-place-search';
import { createMemoryHistory, createRootRoute, createRoute, createRouter, Outlet, RouterProvider } from '@tanstack/react-router';
import { Route as ResearchRoute } from '../src/routes/research';
import { deleteGuestTree, loadGuestTree, saveGuestTree } from '../src/storage/guest-tree';

/** Exercises the rendered edited-search flow without a live provider request. */
export async function checkEditedPlaceRanking(beforeCleanup?: () => void | Promise<void>) {
  const host = document.createElement('main'); host.className = 'account-page research-page'; document.body.append(host);
  const root = createRoot(host);
  const originalFetch = window.fetch;
  const cacheBefore = localStorage.getItem('gedflow-place-search-de-v3');
  const suffix = Date.now();
  const place = `Krasna, Akkerman, Bessarabien | Krasne, Odessa, Ukraine`;
  const selections: MapSearchResult[] = [];
  let cancelled = false;
  const queries: string[] = [];
  const results: MapSearchResult[] = [
    { id: 'weak', label: 'Krasne, Lwiw, Ukraine', lat: 49.9, lon: 24.7 },
    { id: 'likely', label: 'Krasne, Odessa, Ukraine', lat: 46.5, lon: 29.8 },
  ];
  window.fetch = async (input, init) => {
    const url = new URL(String(input), location.href);
    if (!url.pathname.endsWith('/geocoding.search')) return originalFetch(input, init);
    queries.push(JSON.parse(url.searchParams.get('input')!).query);
    return new Response(JSON.stringify({ result: { data: results } }), { headers: { 'content-type': 'application/json' } });
  };
  const waitFor = async (condition: () => boolean, message: string) => {
    const deadline = Date.now() + 4000;
    while (!condition() && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 10));
    if (!condition()) throw new Error(message);
  };
  try {
    flushSync(() => root.render(<ResearchPlaceResolution place={place} disabled={false} onResolve={result => { selections.push(result); }} onCancel={() => { cancelled = true; }} />));
    const input = host.querySelector<HTMLInputElement>('input[type=search]')!;
    const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    flushSync(() => { setValue.call(input, `Krasne ${suffix}`); input.dispatchEvent(new Event('input', { bubbles: true })); });
    flushSync(() => host.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
    await waitFor(() => host.querySelectorAll('.research-manual-place-results button').length === 2, 'Edited search must show both provider results.');
    if (!queries.some(query => query.includes(String(suffix)))) throw new Error('The edited query must reach the search provider.');
    const buttons = [...host.querySelectorAll<HTMLButtonElement>('.research-manual-place-results button')];
    if (!buttons[0]!.textContent?.includes(results[1]!.label)) throw new Error('Edited search must rank the matching original region before a weaker provider-first result.');
    if (buttons.filter(button => button.dataset.recommended === 'true').length !== 1 || !buttons[0]!.textContent?.includes('Wahrscheinlichster Treffer')) throw new Error('Edited search must visibly mark exactly one recommended match.');
    if (!buttons[0]!.textContent?.includes('Odessa')) throw new Error('The original regional context must remain visible.');
    if (selections.length) throw new Error('A recommendation must never apply a location automatically.');
    buttons[0]!.click();
    const selected = selections.at(-1);
    if (selected?.id !== 'likely' || selected.lat !== results[1]!.lat || selected.lon !== results[1]!.lon) throw new Error('Selecting the ranked match must retain the provider coordinates.');
    host.querySelector<HTMLButtonElement>('.research-reset-filters')!.click();
    if (!cancelled) throw new Error('The edit flow must remain cancellable.');
    await beforeCleanup?.();
    return ['Edited search ranking', 'Original geographic context', 'Visible recommendation', 'Explicit selection', 'Cancellation'];
  } finally {
    flushSync(() => root.unmount()); host.remove(); window.fetch = originalFetch;
    if (cacheBefore === null) localStorage.removeItem('gedflow-place-search-de-v3'); else localStorage.setItem('gedflow-place-search-de-v3', cacheBefore);
  }
}

/** Mount the real research route and advance its native inactivity callback. */
export async function checkResearchGuestExpiry() {
  if (await loadGuestTree()) throw new Error('Use an isolated browser with empty guest storage.');
  const people = [{ id: 'qa-research-expiry', data: { gender: 'U' as const, label: 'Guest expiry QA' }, rels: { parents: [], spouses: [], children: [] } }];
  await saveGuestTree(people, people[0]!.id, 60_000, 'create_tree', 'Research expiry QA');
  const stored = (await loadGuestTree())!;
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  const originalInterval = window.setInterval;
  const originalGet = IDBObjectStore.prototype.get;
  const originalNow = Date.now;
  const ticks: Array<() => void> = [];
  const requests: IDBRequest[] = [];
  let fullTreeReads = 0;
  const waitFor = async (condition: () => boolean, message: string) => {
    const deadline = originalNow() + 4000;
    while (!condition() && originalNow() < deadline) await new Promise(resolve => setTimeout(resolve, 10));
    if (!condition()) throw new Error(message);
  };
  window.setInterval = ((handler: TimerHandler, timeout?: number, ...args: unknown[]) => {
    if (timeout === 60_000 && typeof handler === 'function') ticks.push(() => handler(...args));
    return originalInterval.call(window, handler, timeout, ...args);
  }) as typeof window.setInterval;
  try {
    const parent = createRootRoute({ component: Outlet });
    const route = createRoute({ getParentRoute: () => parent, path: '/research', component: ResearchRoute.options.component, validateSearch: ResearchRoute.options.validateSearch });
    const router = createRouter({ routeTree: parent.addChildren([route]), history: createMemoryHistory({ initialEntries: ['/research?treeId=guest%3Acurrent'] }) });
    flushSync(() => root.render(<RouterProvider router={router} />));
    await waitFor(() => !!host.querySelector('.research-workspace') && ticks.length > 0, 'The real guest research route must finish loading and register its inactivity check.');
    await new Promise(resolve => setTimeout(resolve, 100));
    IDBObjectStore.prototype.get = function (key) {
      if (this.name === 'trees' && key === 'current') fullTreeReads++;
      const request = originalGet.call(this, key); requests.push(request); return request;
    };
    ticks.at(-1)!();
    await waitFor(() => requests.length > 0, 'The inactivity check must consult browser storage.');
    await new Promise<void>((resolve, reject) => {
      const request = requests[0]!;
      if (request.readyState === 'done') resolve();
      else { request.addEventListener('success', () => resolve(), { once: true }); request.addEventListener('error', () => reject(request.error), { once: true }); }
    });
    await new Promise(resolve => setTimeout(resolve, 20));
    if (fullTreeReads) throw new Error('Research inactivity checks must not read or expand the full guest tree/history.');
    if (!host.querySelector('.research-workspace')) throw new Error('An active guest tree must remain visible.');
    Date.now = () => stored.expiresAt + 1;
    ticks.at(-1)!();
    await waitFor(() => host.querySelector('[role=alert]')?.textContent?.includes('abgelaufen') === true, 'An expired guest tree must be removed from the research UI.');
    Date.now = originalNow;
    if (await loadGuestTree()) throw new Error('Expiry must delete the underlying guest tree.');
    return ['Real research route', 'Metadata-only inactivity check', 'Active guest retained', 'Expired guest removed'];
  } finally {
    Date.now = originalNow; IDBObjectStore.prototype.get = originalGet; window.setInterval = originalInterval;
    flushSync(() => root.unmount()); host.remove();
    const remaining = await loadGuestTree();
    if (remaining?.data[0]?.id === people[0]!.id) await deleteGuestTree();
  }
}
