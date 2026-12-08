import { expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { TreeStatistics } from '../src/components/tree-statistics';
import { RouterContextProvider, createRouter, createRootRoute, createRoute, createMemoryHistory } from '@tanstack/react-router';
import type { ReactNode } from 'react';

const root = createRootRoute();
const router = createRouter({ routeTree: root.addChildren([createRoute({ getParentRoute: () => root, path: '/editor',
  validateSearch: (search: Record<string, unknown>) => ({ treeId: search.treeId, personId: search.personId }),
})]), history: createMemoryHistory({ initialEntries: ['/'] }) });
const renderStatistics = (node: ReactNode) => renderToStaticMarkup(<RouterContextProvider router={router}>{node}</RouterContextProvider>);

test('statistics explanations are available through named info controls and hidden initially', () => {
  const html = renderToStaticMarkup(<TreeStatistics data={[]} />);
  expect(html).toContain('aria-label="How life status is counted"');
  expect(html).toContain('aria-label="How ages are calculated"');
  expect(html).toContain('aria-label="How family structure is counted"');
  expect(html).toContain('aria-label="How parent ages are calculated"');
  expect(html.match(/role="tooltip"[^>]*hidden=""/g)).toHaveLength(4);
  expect(html).not.toMatch(/<p[^>]*>Age statistics use/);
  expect(html).not.toMatch(/<p[^>]*>The deceased count follows/);
  expect(html).toContain('Add a person or import a family tree');
  expect(html).toMatch(/<time dateTime="(\d{4})-(\d{2})-(\d{2})">\d{2}\.\d{2}\.\d{4}<\/time>/);
});

test('parent age records identify the person visibly and expose relatives at the matching birth', () => {
  const html = renderStatistics(<TreeStatistics treeId="family-tree" data={[
    { id: 'parent', data: { gender: 'U', label: 'Alex', birthday: '01 JAN 1980' }, rels: { parents: [], spouses: [], children: ['child', 'older'] } },
    { id: 'other', data: { gender: 'U', label: 'Blair', birthday: '01 JAN 1982' }, rels: { parents: [], spouses: [], children: ['child', 'later'] } },
    { id: 'child', data: { gender: 'U', label: 'Charlie', birthday: '01 JAN 2000' }, rels: { parents: [], spouses: [], children: [] } },
    { id: 'older', data: { gender: 'U', label: 'Drew', birthday: '1999' }, rels: { parents: [], spouses: [], children: [] } },
    { id: 'later', data: { gender: 'U', label: 'Ellis', birthday: '01 MAR 2002' }, rels: { parents: [], spouses: [], children: [] } },
  ]} />);
  expect(html).toContain('personId=other');
  expect(html).toContain('personId=parent');
  expect(html).toContain('treeId=family-tree');
  expect(html).toContain('aria-label="Youngest parent: family at this birth"');
  expect(html).toContain('aria-label="Oldest parent: family at this birth"');
  expect(html).toContain('01.01.2000');
  expect(html).toContain('Charlie');
  expect(html).toContain('Newborn');
  expect(html).toContain('0 years');
  expect(html).toContain('about 1 years');
  expect(html).toContain('Later births');
  expect(html).toContain('2 years, 2 months later');
  expect(html).toContain('personId=later');
});

test('account contribution methodology stays available behind its own info control', () => {
  const html = renderToStaticMarkup(<TreeStatistics data={[]} treeId="account-tree" canReadHistory />);
  expect(html).toContain('aria-label="How contributions are counted"');
  expect(html).toContain('Restores do not count as new people.');
  expect(html.match(/role="tooltip"[^>]*hidden=""/g)).toHaveLength(5);
  expect(html).not.toMatch(/<p[^>]*>People are counted when/);
});
