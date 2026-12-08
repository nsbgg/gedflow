import { expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { LifeStatusSelector } from '../src/components/life-status-selector';

test('life status offers four labelled radio choices in the requested order', () => {
  const html = renderToStaticMarkup(<LifeStatusSelector value="unknown" onChange={() => {}} />);
  expect(html).toContain('role="radiogroup"');
  expect([...html.matchAll(/<input[^>]*value="(automatic|living|unknown|deceased)"/g)].map(match => match[1]))
    .toEqual(['automatic', 'living', 'unknown', 'deceased']);
  expect(html.match(/checked=""/g)).toHaveLength(1);
  expect(html).toMatch(/checked=""[^>]*value="unknown"/);
  for (const label of ['Automatic', 'Living', 'Unknown', 'Deceased']) expect(html).toContain(`>${label}</span>`);
});

test('read-only life status disables every choice without hiding the selection', () => {
  const html = renderToStaticMarkup(<LifeStatusSelector value="automatic" disabled onChange={() => {}} />);
  expect(html.match(/disabled=""/g)).toHaveLength(4);
  expect(html).toMatch(/checked=""[^>]*value="automatic"/);
});
