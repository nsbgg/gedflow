import { expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { createMemoryHistory, createRootRoute, createRouter, RouterContextProvider } from '@tanstack/react-router';
import { Route } from '../src/routes/statistics';

for (const treeId of ['account-tree-b', 'guest:current']) {
  test(`statistics back navigation retains the viewed tree ${treeId}`, async () => {
    const root = createRootRoute();
    const statistics = Route.update({ getParentRoute: () => root, id: '/statistics', path: '/statistics' } as any);
    const router = createRouter({ routeTree: root.addChildren([statistics]),
      history: createMemoryHistory({ initialEntries: [`/statistics?treeId=${encodeURIComponent(treeId)}`] }) });
    await router.load();
    const StatisticsPage = Route.options.component!;
    const html = renderToStaticMarkup(<RouterContextProvider router={router}><StatisticsPage /></RouterContextProvider>);
    const back = html.match(/<a[^>]*aria-label="Back to editor"[^>]*>/)?.[0];
    expect(back).toBeDefined();
    expect(back).toContain(`href="/editor?treeId=${encodeURIComponent(treeId)}"`);
  });
}
