import { MAP_CONSENT_KEY, readMapConsent, saveMapConsent, type MapConsent } from './research-map-controls';

export const MAP_THEME_KEY = 'gedflow-map-theme';
export type MapTheme = 'light' | 'dark';
type PreferenceStorage = Pick<Storage, 'getItem' | 'setItem'>;

/** Injectable browser boundaries keep cookie behaviour testable without a DOM. */
export type MapPreferenceEnvironment = {
  document?: Pick<Document, 'cookie'> | null;
  storage?: PreferenceStorage | null;
  protocol?: string;
};

const unavailableStorage: PreferenceStorage = { getItem: () => null, setItem: () => {} };

function cookieDocument(environment?: MapPreferenceEnvironment) {
  try {
    return environment && 'document' in environment ? environment.document
      : typeof document === 'undefined' ? undefined : document;
  } catch { return undefined; }
}

function preferenceStorage(environment?: MapPreferenceEnvironment): PreferenceStorage {
  try {
    return (environment && 'storage' in environment ? environment.storage
      : typeof localStorage === 'undefined' ? undefined : localStorage) ?? unavailableStorage;
  } catch { return unavailableStorage; }
}

/** Undefined means absent/unavailable; an empty or malformed value stays present. */
function readCookie(name: string, environment?: MapPreferenceEnvironment): string | undefined {
  try {
    const cookie = cookieDocument(environment)?.cookie;
    const entry = cookie?.split(';').map(value => value.trim()).find(value => value.startsWith(`${name}=`));
    return entry?.slice(name.length + 1);
  } catch { return undefined; }
}

function writeCookie(name: string, value: string, environment?: MapPreferenceEnvironment) {
  try {
    const target = cookieDocument(environment);
    if (!target) return;
    const protocol = environment?.protocol ?? (typeof location === 'undefined' ? undefined : location.protocol);
    target.cookie = `${name}=${value}; Path=/; SameSite=Lax; Max-Age=31536000${protocol === 'https:' ? '; Secure' : ''}`;
  } catch { /* Local storage remains a fallback when browser cookie access is blocked. */ }
}

export function readMapConsentCookie(environment?: MapPreferenceEnvironment): MapConsent {
  const cookie = readCookie(MAP_CONSENT_KEY, environment);
  if (cookie !== undefined) return cookie === 'allowed' || cookie === 'denied' ? cookie : 'unset';
  const legacy = readMapConsent(preferenceStorage(environment));
  if (legacy !== 'unset') writeCookie(MAP_CONSENT_KEY, legacy, environment);
  return legacy;
}

/** Only this enum is stored; no people, locations or other genealogy data. */
export function saveMapConsentCookie(choice: Exclude<MapConsent, 'unset'>, environment?: MapPreferenceEnvironment): void {
  if (choice !== 'allowed' && choice !== 'denied') return;
  writeCookie(MAP_CONSENT_KEY, choice, environment);
  // Mirroring also keeps old clients/storage events compatible with the choice.
  saveMapConsent(choice, preferenceStorage(environment));
}

/** Map appearance deliberately does not read the app, OS or browser colour theme. */
export function readMapTheme(environment?: MapPreferenceEnvironment): MapTheme {
  const cookie = readCookie(MAP_THEME_KEY, environment);
  if (cookie !== undefined) return cookie === 'dark' ? 'dark' : 'light';
  try {
    const fallback = preferenceStorage(environment).getItem(MAP_THEME_KEY);
    if (fallback === 'light' || fallback === 'dark') {
      writeCookie(MAP_THEME_KEY, fallback, environment);
      return fallback;
    }
  } catch { /* A missing preference always starts with the same light map. */ }
  return 'light';
}

export function saveMapTheme(theme: MapTheme, environment?: MapPreferenceEnvironment): void {
  if (theme !== 'light' && theme !== 'dark') return;
  writeCookie(MAP_THEME_KEY, theme, environment);
  try { preferenceStorage(environment).setItem(MAP_THEME_KEY, theme); }
  catch { /* The component still applies its selected theme for the current view. */ }
}
