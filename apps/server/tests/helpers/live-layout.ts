// Match browser Origin validation and respect the API's 20 upgrades/minute.
// These opt-in tests need an otherwise idle backend and a 90-second timeout.
let windowStarted = Date.now();
let opened = 0;
export async function openLiveLayoutSocket(): Promise<WebSocket> {
  if (opened >= 16) {
    const remaining = 61_000 - (Date.now() - windowStarted);
    if (remaining > 0) await Bun.sleep(remaining);
    windowStarted = Date.now();
    opened = 0;
  }
  opened++;
  return new WebSocket(process.env.GEDFLOW_TEST_LAYOUT_URL || 'ws://localhost:3000/layout', {
    headers: { Origin: process.env.GEDFLOW_TEST_WEB_ORIGIN || 'http://localhost:3001' },
  });
}
