import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { RouterContextProvider, createMemoryHistory, createRootRoute, createRoute, createRouter } from '@tanstack/react-router';
import { TreeInvitationAcceptance } from '../src/components/tree-sharing';

const tokenA = 'a'.repeat(43), tokenB = 'b'.repeat(43);
const invitationKey = 'gedflow-pending-invitation';
const tick = () => new Promise(resolve => setTimeout(resolve, 0));
async function settle(work: () => void) {
  const environment = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
  const previous = environment.IS_REACT_ACT_ENVIRONMENT;
  environment.IS_REACT_ACT_ENVIRONMENT = true;
  try { await act(work); } finally { environment.IS_REACT_ACT_ENVIRONMENT = previous; }
}
async function waitFor(condition: () => boolean, message: string) {
  const deadline = Date.now() + 1000;
  while (!condition() && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 10));
  if (!condition()) throw new Error(message);
}
const button = (host: HTMLElement, label: string) => [...host.querySelectorAll<HTMLButtonElement>('button')].find(item => item.textContent === label);

/** Real mounted component; no accounts or private database records are touched. */
export async function checkInvitationHashChange() {
  const originalUrl = location.href, saved = sessionStorage.getItem(invitationKey);
  const host = document.createElement('main'); document.body.append(host);
  const root = createRoot(host);
  try {
    sessionStorage.removeItem(invitationKey);
    history.replaceState(null, '', location.pathname + location.search);
    flushSync(() => root.render(<TreeInvitationAcceptance signedIn />));
    await tick();
    if (host.querySelector('.tree-invitation-notice')) throw new Error('A page without an invitation must start without a notice.');
    location.hash = `invite=${tokenA}`;
    await waitFor(() => Boolean(button(host, 'Request access')), 'Opening an invitation on the mounted account page must show Request access without reloading.');
    flushSync(() => button(host, 'Dismiss')!.click());
    if (host.querySelector('.tree-invitation-notice')) throw new Error('Dismiss must hide the invitation.');
    if (sessionStorage.getItem(invitationKey)) throw new Error('Dismiss must remove the tab-local reminder.');
    location.hash = `invite=${tokenB}`;
    await waitFor(() => Boolean(button(host, 'Request access')), 'A second invitation after dismissal must become visible without reloading.');
    return ['Mounted account reacts to URL fragment', 'Dismiss removes reminder', 'Second invitation works'];
  } finally {
    flushSync(() => root.unmount()); host.remove();
    history.replaceState(null, '', originalUrl);
    saved === null ? sessionStorage.removeItem(invitationKey) : sessionStorage.setItem(invitationKey, saved);
  }
}

export async function checkInvitationAsyncIsolation() {
  const originalUrl = location.href, saved = sessionStorage.getItem(invitationKey), originalFetch = window.fetch;
  const host = document.createElement('main'); document.body.append(host);
  const root = createRoot(host);
  const requests: Array<{ token: string; resolve: (value: Response) => void }> = [];
  window.fetch = (input, init) => {
    if (!String(input).includes('/trpc/sharing.accept')) return originalFetch(input, init);
    const token = JSON.parse(String(init?.body)).token as string;
    return new Promise(resolve => requests.push({ token, resolve }));
  };
  const response = (data: object) => Response.json({ result: { data } });
  try {
    sessionStorage.removeItem(invitationKey);
    history.replaceState(null, '', `${location.pathname}${location.search}#invite=${tokenA}`);
    flushSync(() => root.render(<TreeInvitationAcceptance signedIn />));
    await tick();
    flushSync(() => button(host, 'Request access')!.click());
    await waitFor(() => requests.length === 1, 'The first invitation must send its own request.');
    location.hash = `invite=${tokenB}`;
    await waitFor(() => Boolean(button(host, 'Request access')), 'Changing links must allow requesting the new invitation.');
    flushSync(() => button(host, 'Request access')!.click());
    await waitFor(() => requests.length === 2, 'The second invitation must send its own request.');
    if (requests[0]!.token !== tokenA || requests[1]!.token !== tokenB) throw new Error('Each invitation must submit only its own token.');
    await settle(() => {
      requests[0]!.resolve(response({ status: 'approved', requestId: 'old-request', treeId: 'old-tree' }));
    });
    if (button(host, 'Open tree')) throw new Error('Approval for an old invitation must never expose an Open tree action for the new invitation.');
    if (!button(host, 'Please wait…')?.disabled) throw new Error('An old request must not clear the new invitation request’s busy state.');
    requests[1]!.resolve(response({ status: 'pending', requestId: 'new-request' }));
    await waitFor(() => Boolean(button(host, 'Check status')), 'The current invitation must display its own pending result.');
    return ['Old token approval ignored', 'New request keeps its busy state', 'Current token result accepted'];
  } finally {
    flushSync(() => root.unmount()); host.remove(); window.fetch = originalFetch;
    for (const request of requests) request.resolve(response({ status: 'revoked' }));
    history.replaceState(null, '', originalUrl);
    saved === null ? sessionStorage.removeItem(invitationKey) : sessionStorage.setItem(invitationKey, saved);
  }
}

export async function checkInvitationRouterNavigation() {
  const originalUrl = location.href, saved = sessionStorage.getItem(invitationKey);
  const host = document.createElement('main'); document.body.append(host);
  const root = createRoot(host);
  const route = createRootRoute();
  const router = createRouter({ routeTree: route.addChildren([createRoute({ getParentRoute: () => route, path: '/account' })]), history: createMemoryHistory({ initialEntries: ['/account'] }) });
  try {
    sessionStorage.removeItem(invitationKey);
    history.replaceState(null, '', location.pathname + location.search);
    flushSync(() => root.render(<RouterContextProvider router={router}><TreeInvitationAcceptance signedIn /></RouterContextProvider>));
    await tick();
    router.history.push(`/account#invite=${tokenA}`);
    await waitFor(() => Boolean(button(host, 'Request access')), 'SPA router fragment navigation must update a mounted invitation component.');
    flushSync(() => button(host, 'Dismiss')!.click());
    router.history.push(`/account#invite=${tokenB}`);
    await waitFor(() => Boolean(button(host, 'Request access')), 'A second SPA router invitation must become visible.');
    return ['SPA router fragment navigation', 'Second SPA invitation after dismissal'];
  } finally {
    flushSync(() => root.unmount()); host.remove();
    history.replaceState(null, '', originalUrl);
    saved === null ? sessionStorage.removeItem(invitationKey) : sessionStorage.setItem(invitationKey, saved);
  }
}

export async function checkInvitationSessionReminder() {
  const originalUrl = location.href, saved = sessionStorage.getItem(invitationKey);
  const host = document.createElement('main'); document.body.append(host);
  const root = createRoot(host);
  try {
    history.replaceState(null, '', location.pathname + location.search);
    sessionStorage.setItem(invitationKey, JSON.stringify({ token: tokenA, expires: Date.now() + 60_000 }));
    flushSync(() => root.render(<TreeInvitationAcceptance key="restored" signedIn />));
    await tick();
    if (!button(host, 'Request access')) throw new Error('A valid reminder must survive an authentication redirect without its fragment.');
    flushSync(() => button(host, 'Dismiss')!.click());
    flushSync(() => root.render(<TreeInvitationAcceptance key="dismissed" signedIn />));
    if (host.querySelector('.tree-invitation-notice')) throw new Error('A dismissed reminder must not reappear after remount.');
    sessionStorage.setItem(invitationKey, JSON.stringify({ token: tokenA, expires: Date.now() - 1 }));
    flushSync(() => root.render(<TreeInvitationAcceptance key="expired" signedIn />));
    if (host.querySelector('.tree-invitation-notice') || sessionStorage.getItem(invitationKey)) throw new Error('An expired reminder must be discarded.');
    return ['Authentication redirect reminder retained', 'Dismissed reminder stays removed', 'Expired reminder discarded'];
  } finally {
    flushSync(() => root.unmount()); host.remove();
    history.replaceState(null, '', originalUrl);
    saved === null ? sessionStorage.removeItem(invitationKey) : sessionStorage.setItem(invitationKey, saved);
  }
}

export async function checkInvitationPollingIsolation() {
  const originalUrl = location.href, saved = sessionStorage.getItem(invitationKey), originalFetch = window.fetch;
  const originalSetInterval = window.setInterval;
  const host = document.createElement('main'); document.body.append(host);
  const root = createRoot(host);
  const polls: Array<() => void> = [];
  let resolvePoll: ((response: Response) => void) | undefined;
  window.setInterval = ((handler: TimerHandler, delay?: number, ...args: unknown[]) => {
    if (delay === 10_000 && typeof handler === 'function') {
      polls.push(() => handler(...args));
      return originalSetInterval(() => {}, 2_147_483_647);
    }
    return originalSetInterval(handler, delay, ...args);
  }) as typeof window.setInterval;
  window.fetch = async (input, init) => {
    if (String(input).includes('/trpc/sharing.accept')) return Response.json({ result: { data: { status: 'pending', requestId: 'old-request' } } });
    if (String(input).includes('/trpc/sharing.requestStatus')) return new Promise(resolve => { resolvePoll = resolve; });
    return originalFetch(input, init);
  };
  try {
    sessionStorage.removeItem(invitationKey);
    history.replaceState(null, '', `${location.pathname}${location.search}#invite=${tokenA}`);
    flushSync(() => root.render(<TreeInvitationAcceptance signedIn />));
    await tick();
    await settle(() => button(host, 'Request access')!.click());
    await waitFor(() => polls.length === 1, 'A pending request must install status polling.');
    polls[0]!();
    await waitFor(() => Boolean(resolvePoll), 'The pending request must check its status.');
    location.hash = `invite=${tokenB}`;
    await waitFor(() => Boolean(button(host, 'Request access')), 'Changing links must reset the pending request.');
    await settle(() => resolvePoll!(Response.json({ result: { data: { status: 'approved', requestId: 'old-request', treeId: 'old-tree' } } })));
    if (button(host, 'Open tree') || !button(host, 'Request access')) throw new Error('A polled approval from an old invitation must not affect its replacement.');
    return ['Pending request polls', 'Old polled approval ignored after link change'];
  } finally {
    flushSync(() => root.unmount()); host.remove(); window.fetch = originalFetch; window.setInterval = originalSetInterval;
    resolvePoll?.(Response.json({ result: { data: { status: 'revoked' } } }));
    history.replaceState(null, '', originalUrl);
    saved === null ? sessionStorage.removeItem(invitationKey) : sessionStorage.setItem(invitationKey, saved);
  }
}

export async function checkAllInvitationRegressions() {
  return [await checkInvitationHashChange(), await checkInvitationAsyncIsolation(), await checkInvitationRouterNavigation(), await checkInvitationSessionReminder(), await checkInvitationPollingIsolation()];
}
