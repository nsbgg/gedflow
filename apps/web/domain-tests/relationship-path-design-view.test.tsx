import { expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { RelationshipTypeSettings } from '../src/components/relationship-type-settings';
import { RelationshipPathDesign } from '../src/components/relationship-path-design';

test('custom designs offer independent resets without a form-wide reset action', () => {
  const html = renderToStaticMarkup(<RelationshipPathDesign value={{ color: '#cf7ee8', width: 5, lineStyle: 'dash-dot' }} kind="partner" onChange={() => {}} />);
  expect(html).toContain('aria-label="Reset line color to default"');
  expect(html).toContain('aria-label="Reset line width to default"');
  expect(html).not.toContain('type="reset"');
});

test('new relationship types show a default path preview and explicit appearance choices', () => {
  const html = renderToStaticMarkup(<RelationshipTypeSettings definitions={[]} data={[]} onChange={() => {}} />);
  expect(html).toContain('Relation path preview');
  expect(html).toContain('type="radio"');
  expect(html).toContain('value="default"');
  expect(html).toContain('value="custom"');
  expect(html).toContain('Custom design');
  expect(html).not.toContain('Relation line width');
});

test('read-only relationship type settings do not expose design controls', () => {
  const html = renderToStaticMarkup(<RelationshipTypeSettings definitions={[]} data={[]} readOnly onChange={() => {}} />);
  expect(html).not.toContain('value="custom"');
  expect(html).not.toContain('Relation line width');
});
