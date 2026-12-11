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
    assertTheme(theme: 'light' | 'dark', fullscreen: boolean) {
      const controls = host.querySelector<HTMLElement>('.research-timeline-controls')!;
      const slider = controls.querySelector<HTMLInputElement>('input[type=range]')!;
      const popup = controls.querySelector<HTMLElement>('.research-timeline-help > p')!;
      const background = fullscreen ? (theme === 'light' ? 'rgb(247, 250, 244)' : 'rgb(32, 40, 32)') : 'rgb(35, 46, 34)';
      const text = fullscreen ? (theme === 'light' ? 'rgb(38, 53, 32)' : 'rgb(211, 230, 186)') : 'rgb(238, 244, 230)';
      if (frame.contains(controls) !== fullscreen) throw new Error('Theme check requires the expected fullscreen state');
      if (getComputedStyle(controls).backgroundColor !== background) throw new Error('Timeline panel must follow the fullscreen map theme only');
      if (getComputedStyle(controls.querySelector('output')!).color !== text) throw new Error('Selected year needs matching readable text');
      if (getComputedStyle(popup).backgroundColor !== (fullscreen ? background : 'rgb(32, 42, 32)')) throw new Error('Timeline help popup must follow the same theme scope');
      if (fullscreen) {
        const accent = theme === 'light' ? 'rgb(69, 99, 50)' : 'rgb(183, 212, 142)';
        const muted = theme === 'light' ? 'rgb(82, 99, 75)' : 'rgb(184, 197, 174)';
        const bounds = [...controls.querySelectorAll('.research-timeline-bounds > span')];
        if (bounds.length !== 2 || bounds.some(label => getComputedStyle(label).color !== muted)) throw new Error('Both year bounds need readable theme colors');
        if (getComputedStyle(slider).accentColor !== accent || getComputedStyle(slider).colorScheme !== theme) throw new Error('Native year slider must use the matching theme');
        if (getComputedStyle(popup).color !== text) throw new Error('Help popup text must contrast with its surface');
      }
      return { theme, fullscreen, background, text };
    },
    dispose() { frame.requestFullscreen = originalRequest; flushSync(() => root.unmount()); host.remove(); },
  };
}
