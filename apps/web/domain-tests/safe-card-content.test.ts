import { expect, test } from 'bun:test';
import CardHtml from '../src/renderers/card-html';
import { CardText, CardImage } from '../src/renderers/card-svg/templates';
import { safeImageUrl } from '../src/renderers/safe-content';

test('HTML and SVG card data cannot inject elements or attribute handlers', () => {
  const attack = '<img src=data:, onerror=globalThis.__probe=1>';
  const d: any = { tid: '\" onmouseover=alert(1) x=\"', depth: 0, data: { id: 'a', data: { gender: 'U', name: attack, avatar: '\" onerror=alert(1) x=\"' }, rels: { parents: [], spouses: [], children: [] } } };
  let html = '';
  const host: any = { set innerHTML(value: string) { html = value; }, querySelector: () => ({ addEventListener() {} }) };
  const oldLocation = globalThis.location;
  try {
    globalThis.location = { origin: 'https://example.test' } as any;
    CardHtml({ style: 'imageRect', onCardClick() {}, onCardUpdate() {}, mini_tree: false, card_dim: {} as any,
      empty_card_label: '', unknown_card_label: '', cardImageField: 'avatar', card_display: [person => String(person.data.name)], store: {} as any }).call(host, d);
  } finally { globalThis.location = oldLocation; }
  expect(html).toContain('&lt;img');
  expect(html).not.toContain('<img src=data:');
  expect(html).toContain('data-id="&quot; onmouseover=alert(1) x=&quot;"');
  expect(html).not.toContain('src="" onerror=');
  const svg = CardText({ d, card_dim: {} as any, card_display: () => attack }).template;
  expect(svg).toContain('&lt;img');
  expect(svg).not.toContain('<img');
  expect(CardImage({ d, image: '\" onload=alert(1) x=\"', card_dim: {} as any }).template).not.toContain('href="" onload=');
});

test('image URLs reject executable schemes and embedded SVG', () => {
  for (const value of ['javascript:alert(1)', 'data:text/html,<script>', 'data:image/svg+xml;base64,AAAA', 'file:///private']) expect(safeImageUrl(value)).toBe('');
  expect(safeImageUrl('data:image/png;base64,AAAA')).toBe('data:image/png;base64,AAAA');
  expect(safeImageUrl('https://example.test/a.png')).toBe('https://example.test/a.png');
});
