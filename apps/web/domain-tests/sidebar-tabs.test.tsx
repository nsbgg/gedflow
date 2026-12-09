import { expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { PersonEditorTabs, SettingsTabs } from '../src/components/settings-tabs';

test('editor categories have visible labels, including relationship management', () => {
  const settings = renderToStaticMarkup(<SettingsTabs active="graph" onChange={() => {}} onOpenResearch={async () => {}} />);
  const person = renderToStaticMarkup(<PersonEditorTabs active="relations" onChange={() => {}} />);
  // aria-label and hover-only tooltips do not help someone discover the controls.
  expect(settings).toMatch(/>Graph settings<\//);
  expect(settings).toMatch(/>Statistics<\//);
  expect(settings).toMatch(/>Forschung<\//);
  expect(settings).not.toContain('settings-panel-research');
  expect(person).toMatch(/>Relationen<\//);
});
