import { expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { TreeSharing } from '../src/components/tree-sharing';

test('owner can create a limited invitation without knowing recipient emails', () => {
  const html = renderToStaticMarkup(<TreeSharing treeId="00000000-0000-4000-8000-000000000001" role="owner" />);
  expect(html).not.toContain('type="email"');
  expect(html).toContain('Maximum people');
  expect(html).toContain('type="number"');
  expect(html).toContain('min="1"');
  expect(html).toContain('max="1000"');
  expect(html).toContain('owner approval');
});

test('editors and viewers cannot create links or approve new members', () => {
  for (const role of ['editor', 'viewer']) {
    const html = renderToStaticMarkup(<TreeSharing treeId="00000000-0000-4000-8000-000000000001" role={role} />);
    expect(html).not.toContain('<form');
    expect(html).not.toContain('Create invitation');
    expect(html).not.toContain('Approve request');
  }
});
