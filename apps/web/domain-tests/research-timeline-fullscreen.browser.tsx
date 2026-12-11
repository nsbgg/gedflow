import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { ResearchTimeline } from '../src/components/research-timeline';
import type { Data } from '../src/types/data';

/** Run in an isolated browser profile, then use trusted clicks/keys on the controls. */
export function mountTimelineFullscreenCheck() {
  const host = document.createElement('main');
  host.className = 'account-page research-page';
  host.style.cssText = 'position:fixed;inset:0;z-index:10001;overflow:auto;background:#151715';
  document.body.append(host);
  const root = createRoot(host);
  const data: Data = [1850, 1950].map((year, index) => ({
    id: `timeline-qa-${index}`, data: { gender: 'U', name: `Timeline QA ${index}`, birthday: String(year), birthPlace: 'Berlin', birthLocation: { latitude: 52.52, longitude: 13.405 } },
    rels: { parents: [], spouses: [], children: [] },
  }));
  flushSync(() => root.render(<ResearchTimeline data={data} research={{ notes: [], media: [] }} />));
  const frame = host.querySelector<HTMLDivElement>('.research-map-frame')!;
  const originalRequest = frame.requestFullscreen;
  return {
    useFallback() { frame.requestFullscreen = async () => { throw new Error('Fullscreen unavailable for fallback test'); }; },
    assert(fullscreen: boolean, year: number, entries: number) {
      const slider = host.querySelector<HTMLInputElement>('#research-timeline-year');
      if (!slider || host.querySelectorAll('#research-timeline-year').length !== 1) throw new Error('Exactly one year slider must remain mounted');
      if (frame.contains(slider) !== fullscreen) throw new Error('Fullscreen must contain the year slider; ordinary view must retain its bottom toolbar');
      if (Number(slider.value) !== year) throw new Error(`Selected year must remain ${year}`);
      if (host.querySelector('.research-timeline-entry-count strong')?.textContent !== String(entries)) throw new Error('Changing the fullscreen slider must filter timeline entries');
      if (fullscreen) {
        const toolbar = host.querySelector('.research-timeline-controls')!.getBoundingClientRect();
        for (const selector of ['.research-map-legend', '.leaflet-control-attribution']) {
          const element = frame.querySelector(selector);
          if (element && element.getBoundingClientRect().bottom > toolbar.top) throw new Error(`${selector} must remain above the timeline toolbar`);
        }
      }
      return { fullscreen, year, entries, fallback: frame.classList.contains('research-map-expanded'), native: document.fullscreenElement === frame };
    },
    assertExitFocus() {
      if (document.activeElement !== frame.querySelector('.research-fullscreen-button')) throw new Error('Leaving fullscreen must return focus to its button');
      return true;
    },
    dispose() { frame.requestFullscreen = originalRequest; flushSync(() => root.unmount()); host.remove(); },
  };
}
