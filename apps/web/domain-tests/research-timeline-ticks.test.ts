import { expect, test } from 'bun:test';
import { researchTimelineTicks, researchTimelineMinorTicks } from '../src/utils/research-timeline-ticks';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ResearchTimeline } from '../src/components/research-timeline';

test('timeline marks every fiftieth year within the recorded range', () => {
  expect(researchTimelineTicks(1750, 1850)).toEqual([
    { year: 1750, position: 0 }, { year: 1800, position: 50 }, { year: 1850, position: 100 },
  ]);
  expect(researchTimelineTicks(1721, 2026).map(tick => tick.year)).toEqual([1750, 1800, 1850, 1900, 1950, 2000]);
});

test('short, single-year and invalid ranges have safe tick positions', () => {
  expect(researchTimelineTicks(1761, 1799)).toEqual([]);
  expect(researchTimelineTicks(1800, 1800)).toEqual([{ year: 1800, position: 50 }]);
  expect(researchTimelineTicks(1801, 1801)).toEqual([]);
  expect(researchTimelineTicks(1900, 1800)).toEqual([]);
  expect(researchTimelineTicks(0, 1900)).toEqual([]);
  expect(researchTimelineTicks(1800, Infinity)).toEqual([]);
});

test('minor marks show decades between the labelled fifty-year milestones', () => {
  expect(researchTimelineMinorTicks(1750, 1800)).toEqual([
    { year: 1760, position: 20 }, { year: 1770, position: 40 },
    { year: 1780, position: 60 }, { year: 1790, position: 80 },
  ]);
  expect(researchTimelineMinorTicks(1968, 2023).map(tick => tick.year)).toEqual([1970, 1980, 1990, 2010, 2020]);
  expect(researchTimelineMinorTicks(1760, 1760)).toEqual([{ year: 1760, position: 50 }]);
  expect(researchTimelineMinorTicks(1750, 1750)).toEqual([]);
  expect(researchTimelineMinorTicks(1761, 1769)).toEqual([]);
  for (const [min, max] of [[1800, 1700], [0, 1800], [1700, Infinity], [1700, 10000], [1700.5, 1800]]) {
    expect(researchTimelineMinorTicks(min!, max!)).toEqual([]);
  }
});

test('timeline renders calendar tick labels above the accessible unchanged range slider', () => {
  const html = renderToStaticMarkup(createElement(ResearchTimeline, {
    data: [{ id: 'alice', data: { gender: 'F', label: 'Alice', birthday: '1721', deathDate: '2026' }, rels: { parents: [], spouses: [], children: [] } }],
    research: { notes: [], media: [] },
  }));
  expect(html.match(/class="research-timeline-tick"/g)).toHaveLength(6);
  expect(html.match(/class="research-timeline-minor-tick"/g)).toHaveLength(24);
  expect(html).toContain('class="research-timeline-minor-ticks" aria-hidden="true"');
  expect(html).not.toContain('<span>1730</span>');
  expect(html).toContain('<span>1750</span>');
  expect(html).toContain('<span>2000</span>');
  expect(html).toContain('aria-label="Jahr der Zeitansicht"');
  expect(html).toContain('min="1721" max="2026" step="1"');
  expect(html.indexOf('research-timeline-ticks')).toBeLessThan(html.indexOf('id="research-timeline-year"'));
});
