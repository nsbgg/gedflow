import { expect, test } from 'bun:test';
import { MAP_THEME_KEY, readMapConsentCookie, readMapTheme, saveMapConsentCookie, saveMapTheme, type MapPreferenceEnvironment } from '../src/utils/research-map-preferences';
import { MAP_CONSENT_KEY } from '../src/utils/research-map-controls';

function preferences(initialCookies: Record<string, string> = {}, initialStorage: Record<string, string> = {}, cookiesBlocked = false) {
  const cookies = new Map(Object.entries(initialCookies));
  const storage = new Map(Object.entries(initialStorage));
  const writes: string[] = [];
  const document = {
    get cookie() { return [...cookies].map(([key, value]) => `${key}=${value}`).join('; '); },
    set cookie(value: string) {
      writes.push(value);
      if (cookiesBlocked) return;
      const [pair] = value.split(';');
      const separator = pair!.indexOf('=');
      cookies.set(pair!.slice(0, separator), pair!.slice(separator + 1));
    },
  };
  const environment: MapPreferenceEnvironment = { document, protocol: 'https:', storage: {
    getItem: key => storage.get(key) ?? null,
    setItem: (key, value) => { storage.set(key, value); },
  } };
  return { environment, cookies, storage, writes };
}

test('a saved map decision persists in a one-year first-party cookie with HTTPS protection', () => {
  const state = preferences();
  expect(readMapConsentCookie(state.environment)).toBe('unset');
  saveMapConsentCookie('denied', state.environment);
  expect(state.writes).toEqual(['gedflow-map-consent=denied; Path=/; SameSite=Lax; Max-Age=31536000; Secure']);
  expect(readMapConsentCookie(state.environment)).toBe('denied');
  saveMapConsentCookie('allowed', state.environment);
  expect(readMapConsentCookie(state.environment)).toBe('allowed');
  expect(state.cookies.get(MAP_CONSENT_KEY)).toBe('allowed');
});

test('local HTTP development keeps preferences without the HTTPS-only Secure flag', () => {
  const state = preferences();
  saveMapConsentCookie('allowed', { ...state.environment, protocol: 'http:' });
  expect(state.writes[0]).toBe('gedflow-map-consent=allowed; Path=/; SameSite=Lax; Max-Age=31536000');
});

test('consent cookies take priority and absent cookies migrate both existing legacy choices', () => {
  const current = preferences({ [MAP_CONSENT_KEY]: 'denied' }, { [MAP_CONSENT_KEY]: 'allowed' });
  expect(readMapConsentCookie(current.environment)).toBe('denied');
  expect(current.writes).toEqual([]);
  for (const choice of ['allowed', 'denied'] as const) {
    const state = preferences({}, { [MAP_CONSENT_KEY]: choice });
    expect(readMapConsentCookie(state.environment)).toBe(choice);
    expect(state.cookies.get(MAP_CONSENT_KEY)).toBe(choice);
  }
});

test('a malformed present cookie does not restore an outdated consent decision', () => {
  for (const invalid of ['', 'true', 'ALLOW', '%ZZ']) {
    const state = preferences({ [MAP_CONSENT_KEY]: invalid }, { [MAP_CONSENT_KEY]: 'allowed' });
    expect(readMapConsentCookie(state.environment)).toBe('unset');
    expect(state.writes).toEqual([]);
  }
});

test('map theme defaults to light and persists independently from map consent', () => {
  const state = preferences({ theme: 'dark' }, { theme: 'dark' });
  expect(readMapTheme(state.environment)).toBe('light');
  saveMapConsentCookie('denied', state.environment);
  saveMapTheme('dark', state.environment);
  expect(state.cookies.get(MAP_THEME_KEY)).toBe('dark');
  expect(state.writes.at(-1)).toBe('gedflow-map-theme=dark; Path=/; SameSite=Lax; Max-Age=31536000; Secure');
  expect(readMapTheme(state.environment)).toBe('dark');
  expect(readMapConsentCookie(state.environment)).toBe('denied');
  saveMapTheme('light', state.environment);
  expect(readMapTheme(state.environment)).toBe('light');
  const current = preferences({ [MAP_THEME_KEY]: 'light' }, { [MAP_THEME_KEY]: 'dark' });
  expect(readMapTheme(current.environment)).toBe('light');
});

test('blocked cookies fall back to local preferences while unavailable browser APIs remain safe', () => {
  const state = preferences({}, {}, true);
  saveMapConsentCookie('allowed', state.environment);
  saveMapTheme('dark', state.environment);
  expect(readMapConsentCookie(state.environment)).toBe('allowed');
  expect(readMapTheme(state.environment)).toBe('dark');
  expect(state.storage.get(MAP_CONSENT_KEY)).toBe('allowed');
  expect(state.storage.get(MAP_THEME_KEY)).toBe('dark');
  const blocked: MapPreferenceEnvironment = {
    document: { get cookie(): string { throw new Error('Cookies disabled'); }, set cookie(_value: string) { throw new Error('Cookies disabled'); } },
    storage: { getItem: () => { throw new Error('Storage disabled'); }, setItem: () => { throw new Error('Storage disabled'); } },
  };
  expect(readMapConsentCookie(blocked)).toBe('unset');
  expect(readMapTheme(blocked)).toBe('light');
  expect(() => saveMapConsentCookie('denied', blocked)).not.toThrow();
  expect(() => saveMapTheme('dark', blocked)).not.toThrow();
  expect(readMapConsentCookie({ document: null, storage: null })).toBe('unset');
  expect(readMapTheme({ document: null, storage: null })).toBe('light');
  const fallback = preferences({}, { [MAP_CONSENT_KEY]: 'denied', [MAP_THEME_KEY]: 'dark' });
  const unreadableCookies = { ...fallback.environment, document: blocked.document };
  expect(readMapConsentCookie(unreadableCookies)).toBe('denied');
  expect(readMapTheme(unreadableCookies)).toBe('dark');
});

test('invalid theme values default to light and runtime input cannot inject cookie fields', () => {
  const state = preferences({ [MAP_THEME_KEY]: 'auto' }, { [MAP_THEME_KEY]: 'dark' });
  expect(readMapTheme(state.environment)).toBe('light');
  saveMapConsentCookie('allowed; tracking=yes' as 'allowed', state.environment);
  saveMapTheme('dark; tracking=yes' as 'dark', state.environment);
  expect(state.writes).toEqual([]);
});
