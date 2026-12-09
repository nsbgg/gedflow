import { expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { createMemoryHistory, createRootRoute, createRouter, RouterContextProvider } from '@tanstack/react-router';
import { Route } from '../src/routes/research';

for (const treeId of ['account-tree-b', 'guest:current']) {
  test(`research navigation retains tree ${treeId} and selected view`, async () => {
    const root = createRootRoute();
    const research = Route.update({ getParentRoute: () => root, id: '/research', path: '/research' } as any);
    const router = createRouter({ routeTree: root.addChildren([research]), history: createMemoryHistory({
      initialEntries: [`/research?treeId=${encodeURIComponent(treeId)}&view=notes`],
    }) });
    await router.load();
    const Page = Route.options.component!;
    const html = renderToStaticMarkup(<RouterContextProvider router={router}><Page /></RouterContextProvider>);
    expect(html).toContain(`href="/editor?treeId=${encodeURIComponent(treeId)}"`);
    expect(html).toContain('aria-current="page"');
    expect(html).toContain(`view=gallery`);
    expect(html).toContain('Notizen');
    expect(html).toContain('Dokumente');
    expect(html).toContain('view=documents');
    expect(html).not.toContain('Add note'); // Loading never exposes an editable stale tree.
  });
}
