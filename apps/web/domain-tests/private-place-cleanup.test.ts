import { expect, test } from 'bun:test';
import { deleteGuestTree, getGuestSessionId, isGuestTreeActive } from '../src/storage/guest-tree';
import { searchMapLocations } from '../src/utils/research-place-search';

const placeCacheKey = 'gedflow-place-search-de-v3';

test('deleting guest data removes saved and in-memory location searches but preserves map preferences', async () => {
  const originalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const originalFetch = globalThis.fetch;
  const values = new Map<string, string>([['gedflow-map-consent', 'allowed'], ['gedflow-map-theme', 'dark']]);
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
    removeItem: (key: string) => values.delete(key),
  } });
  let requests = 0;
  globalThis.fetch = (async () => {
    requests++;
    return Response.json({ result: { data: [{ id: 'private-test', label: 'Synthetic private residence', lat: 1, lon: 2 }] } });
  }) as typeof fetch;
  try {
    await searchMapLocations('Synthetic cleanup residence', new AbortController().signal);
    expect(values.has(placeCacheKey)).toBe(true);
    await deleteGuestTree();
    expect(values.has(placeCacheKey)).toBe(false);
    await searchMapLocations('Synthetic cleanup residence', new AbortController().signal);
    expect(requests).toBe(2);
    expect(values.get('gedflow-map-consent')).toBe('allowed');
    expect(values.get('gedflow-map-theme')).toBe('dark');
  } finally {
    await deleteGuestTree();
    globalThis.fetch = originalFetch;
    if (originalStorage) Object.defineProperty(globalThis, 'localStorage', originalStorage);
    else Reflect.deleteProperty(globalThis, 'localStorage');
  }
});

test('a late response cannot refill storage cleared by another tab before its storage event arrives', async () => {
  const originalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const originalFetch = globalThis.fetch;
  const values = new Map<string, string>();
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
    removeItem: (key: string) => values.delete(key),
  } });
  let release!: (response: Response) => void;
  globalThis.fetch = (() => new Promise<Response>(resolve => { release = resolve; })) as typeof fetch;
  try {
    const pending = searchMapLocations('Synthetic other-tab late residence', new AbortController().signal);
    values.delete(placeCacheKey);
    values.set('gedflow-place-cache-cleared', 'different-tab-cleanup');
    release(Response.json({ result: { data: [{ id: 'tab-late-test', label: 'Synthetic other-tab late residence', lat: 1, lon: 2 }] } }));
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    expect(values.has(placeCacheKey)).toBe(false);
  } finally {
    await deleteGuestTree();
    globalThis.fetch = originalFetch;
    if (originalStorage) Object.defineProperty(globalThis, 'localStorage', originalStorage);
    else Reflect.deleteProperty(globalThis, 'localStorage');
  }
});

test('a cache deletion in another tab also invalidates this tab memory', async () => {
  const originalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const originalFetch = globalThis.fetch;
  const values = new Map<string, string>();
  const browser = new EventTarget();
  Object.defineProperty(globalThis, 'window', { configurable: true, value: browser });
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
    removeItem: (key: string) => values.delete(key),
  } });
  let requests = 0;
  globalThis.fetch = (async () => {
    requests++;
    return Response.json({ result: { data: [{ id: 'tab-test', label: 'Synthetic shared-browser residence', lat: 1, lon: 2 }] } });
  }) as typeof fetch;
  try {
    await searchMapLocations('Synthetic shared-browser residence', new AbortController().signal);
    values.delete(placeCacheKey);
    const changed = new Event('storage');
    Object.defineProperties(changed, { key: { value: placeCacheKey }, newValue: { value: null } });
    browser.dispatchEvent(changed);
    await searchMapLocations('Synthetic shared-browser residence', new AbortController().signal);
    expect(requests).toBe(2);
  } finally {
    await deleteGuestTree();
    globalThis.fetch = originalFetch;
    if (originalStorage) Object.defineProperty(globalThis, 'localStorage', originalStorage);
    else Reflect.deleteProperty(globalThis, 'localStorage');
    if (originalWindow) Object.defineProperty(globalThis, 'window', originalWindow);
    else Reflect.deleteProperty(globalThis, 'window');
  }
});

test('a late lookup cannot restore erased private queries or return them after deletion', async () => {
  const originalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const originalFetch = globalThis.fetch;
  const values = new Map<string, string>();
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
    removeItem: (key: string) => values.delete(key),
  } });
  let release!: (response: Response) => void;
  globalThis.fetch = (() => new Promise<Response>(resolve => { release = resolve; })) as typeof fetch;
  try {
    const pending = searchMapLocations('Synthetic late private residence', new AbortController().signal);
    await deleteGuestTree();
    release(Response.json({ result: { data: [{ id: 'late-test', label: 'Synthetic late private residence', lat: 1, lon: 2 }] } }));
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    expect(values.has(placeCacheKey)).toBe(false);
  } finally {
    await deleteGuestTree();
    globalThis.fetch = originalFetch;
    if (originalStorage) Object.defineProperty(globalThis, 'localStorage', originalStorage);
    else Reflect.deleteProperty(globalThis, 'localStorage');
  }
});

test('expiring guest activity erases private place queries', async () => {
  const originalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const originalFetch = globalThis.fetch;
  const values = new Map<string, string>();
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
    removeItem: (key: string) => values.delete(key),
  } });
  globalThis.fetch = (async () => Response.json({ result: { data: [{ id: 'expiry-test', label: 'Synthetic expiring residence', lat: 1, lon: 2 }] } })) as typeof fetch;
  try {
    values.set('gedflow-guest-activity', JSON.stringify({ id: 'activity', sessionId: getGuestSessionId(), lastActivity: 1, expiresAt: 2 }));
    await searchMapLocations('Synthetic expiring residence', new AbortController().signal);
    expect(values.has(placeCacheKey)).toBe(true);
    expect(await isGuestTreeActive(2)).toBe(false);
    expect(values.has(placeCacheKey)).toBe(false);
  } finally {
    await deleteGuestTree();
    globalThis.fetch = originalFetch;
    if (originalStorage) Object.defineProperty(globalThis, 'localStorage', originalStorage);
    else Reflect.deleteProperty(globalThis, 'localStorage');
  }
});

test('signing out clears private place queries even when the sign-out request fails', async () => {
  const originalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const originalFetch = globalThis.fetch;
  const values = new Map<string, string>();
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
    removeItem: (key: string) => values.delete(key),
  } });
  globalThis.fetch = (async input => String(input).includes('sign-out')
    ? Response.json({ message: 'Synthetic unavailable sign-out' }, { status: 503 })
    : Response.json({ result: { data: [{ id: 'logout-test', label: 'Synthetic logout residence', lat: 1, lon: 2 }] } })) as typeof fetch;
  try {
    await searchMapLocations('Synthetic logout residence', new AbortController().signal);
    expect(values.has(placeCacheKey)).toBe(true);
    const { authClient } = await import('../src/auth/client');
    await authClient.signOut().catch(() => undefined);
    expect(values.has(placeCacheKey)).toBe(false);
  } finally {
    await deleteGuestTree();
    globalThis.fetch = originalFetch;
    if (originalStorage) Object.defineProperty(globalThis, 'localStorage', originalStorage);
    else Reflect.deleteProperty(globalThis, 'localStorage');
  }
});

for (const status of [200, 503]) {
  test(`finishing sign-out fences searches started while its HTTP ${status} response was pending`, async () => {
    const originalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    const originalFetch = globalThis.fetch;
    const values = new Map<string, string>();
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => values.set(key, value),
      removeItem: (key: string) => values.delete(key),
    } });
    let releaseLogout!: (response: Response) => void;
    let releaseSearch!: (response: Response) => void;
    let startedLogout!: () => void;
    const logoutStarted = new Promise<void>(resolve => { startedLogout = resolve; });
    globalThis.fetch = (() => new Promise<Response>(resolve => { releaseSearch = resolve; })) as typeof fetch;
    try {
      const { authClient } = await import('../src/auth/client');
      const signingOut = authClient.signOut({ fetchOptions: { customFetchImpl: (() => {
        startedLogout();
        return new Promise<Response>(resolve => { releaseLogout = resolve; });
      }) as typeof fetch } });
      await logoutStarted;
      const lateSearch = searchMapLocations(`Synthetic during logout ${status}`, new AbortController().signal);
      releaseLogout(Response.json(status === 200 ? { success: true } : { message: 'Synthetic unavailable sign-out' }, { status }));
      await signingOut;
      releaseSearch(Response.json({ result: { data: [{ id: 'during-logout', label: 'Synthetic during logout', lat: 1, lon: 2 }] } }));
      await expect(lateSearch).rejects.toMatchObject({ name: 'AbortError' });
      expect(values.has(placeCacheKey)).toBe(false);
    } finally {
      await deleteGuestTree();
      globalThis.fetch = originalFetch;
      if (originalStorage) Object.defineProperty(globalThis, 'localStorage', originalStorage);
      else Reflect.deleteProperty(globalThis, 'localStorage');
    }
  });
}

test('sign-out completion also fences searches started while its successful response body was being read', async () => {
  const originalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const originalFetch = globalThis.fetch;
  const values = new Map<string, string>();
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
    removeItem: (key: string) => values.delete(key),
  } });
  let releaseBody!: ReadableStreamDefaultController<Uint8Array>;
  let bodyStarted!: () => void;
  const readingBody = new Promise<void>(resolve => { bodyStarted = resolve; });
  const body = new ReadableStream<Uint8Array>({
    start(controller) { releaseBody = controller; },
    pull() { bodyStarted(); },
  }, { highWaterMark: 0 });
  let releaseSearch!: (response: Response) => void;
  globalThis.fetch = (() => new Promise<Response>(resolve => { releaseSearch = resolve; })) as typeof fetch;
  try {
    const { authClient } = await import('../src/auth/client');
    const signingOut = authClient.signOut({ fetchOptions: { customFetchImpl: (async () => new Response(body, { headers: { 'content-type': 'application/json' } })) as typeof fetch } });
    await readingBody;
    const lateSearch = searchMapLocations('Synthetic during logout JSON', new AbortController().signal);
    releaseBody.enqueue(new TextEncoder().encode('{"success":true}'));
    releaseBody.close();
    await signingOut;
    releaseSearch(Response.json({ result: { data: [{ id: 'during-body', label: 'Synthetic during body', lat: 1, lon: 2 }] } }));
    await expect(lateSearch).rejects.toMatchObject({ name: 'AbortError' });
    expect(values.has(placeCacheKey)).toBe(false);
  } finally {
    await deleteGuestTree();
    globalThis.fetch = originalFetch;
    if (originalStorage) Object.defineProperty(globalThis, 'localStorage', originalStorage);
    else Reflect.deleteProperty(globalThis, 'localStorage');
  }
});

test('a rejected logout transport fences searches started while sign-out was pending', async () => {
  const originalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const originalFetch = globalThis.fetch;
  const values = new Map<string, string>();
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
    removeItem: (key: string) => values.delete(key),
  } });
  let rejectLogout!: (reason: Error) => void;
  let releaseSearch!: (response: Response) => void;
  let startedLogout!: () => void;
  const logoutStarted = new Promise<void>(resolve => { startedLogout = resolve; });
  globalThis.fetch = (() => new Promise<Response>(resolve => { releaseSearch = resolve; })) as typeof fetch;
  try {
    const { authClient } = await import('../src/auth/client');
    const signingOut = authClient.signOut({ fetchOptions: { customFetchImpl: (() => {
      startedLogout();
      return new Promise<Response>((_resolve, reject) => { rejectLogout = reject; });
    }) as typeof fetch } });
    await logoutStarted;
    const lateSearch = searchMapLocations('Synthetic during transport error', new AbortController().signal);
    rejectLogout(new TypeError('Synthetic network error'));
    await expect(signingOut).rejects.toThrow('Synthetic network error');
    releaseSearch(Response.json({ result: { data: [{ id: 'transport-error', label: 'Synthetic after transport error', lat: 1, lon: 2 }] } }));
    await expect(lateSearch).rejects.toMatchObject({ name: 'AbortError' });
    expect(values.has(placeCacheKey)).toBe(false);
  } finally {
    await deleteGuestTree();
    globalThis.fetch = originalFetch;
    if (originalStorage) Object.defineProperty(globalThis, 'localStorage', originalStorage);
    else Reflect.deleteProperty(globalThis, 'localStorage');
  }
});
