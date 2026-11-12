import { expect, test } from 'bun:test';
import { getHtmlEdit, getHtmlNew } from '../src/renderers/create-form-html';
import { highlightAutocompleteLabel } from '../src/features/autocomplete';
import { escapeMarkup } from '../src/renderers/safe-content';

const payload = '\"><img src=data:, onerror=globalThis.__audit=1></textarea>';
const fixture = (editable: boolean): any => ({
  no_edit: true, editable, can_delete: false, title: payload,
  gender_field: { id: payload, initial_value: payload, disabled: false, options: [{ value: payload, label: payload }] },
  fields: [
    ...['text', 'textarea', 'rel_reference'].map(type => ({ type, id: payload, label: payload, rel_label: payload, initial_value: payload })),
    { type: 'select', id: payload, label: payload, placeholder: payload, initial_value: payload, options: [{ value: payload, label: payload }] },
  ],
  linkExistingRelative: { title: payload, select_placeholder: payload, options: [{ value: payload, label: payload }] },
});

for (const editable of [false, true]) test(`legacy forms escape all data in ${editable ? 'editable' : 'read-only'} mode`, () => {
  for (const html of [getHtmlEdit(fixture(editable)), getHtmlNew(fixture(editable))]) {
    expect(html).not.toContain('<img');
    expect(html).not.toContain(payload);
    expect(html).toContain(escapeMarkup(payload));
    expect(html).not.toContain('value="' + payload);
  }
});

test('escaping preserves ordinary names and select placeholder text', () => {
  const creator = fixture(true);
  creator.linkExistingRelative = undefined;
  creator.fields = [{ type: 'select', id: 'name', label: 'Tom & Jane', options: [] }];
  const html = getHtmlEdit(creator);
  expect(html).toContain('Select Tom &amp; Jane');
  expect(html).not.toContain('&amp;amp;');
});

test('autocomplete escapes every segment while preserving trusted highlighting', () => {
  expect(highlightAutocompleteLabel(payload, '')).toBe(escapeMarkup(payload));
  expect(highlightAutocompleteLabel(payload, 'missing')).toBe(escapeMarkup(payload));
  expect(highlightAutocompleteLabel(payload, '<img')).toContain('<strong>&lt;img</strong>');
  expect(highlightAutocompleteLabel(payload, '<img')).not.toContain('<img');
  expect(highlightAutocompleteLabel('Tom & Jane', 'JANE')).toBe('Tom &amp; <strong>Jane</strong>');
});
