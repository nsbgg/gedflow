import { expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { ResearchPlaceReferences } from '../src/components/research-place-references';
import type { Data } from '../src/types/data';

const person = (id: string, label: string, extra: Record<string, unknown> = {}): Data[number] => ({ id, data: {gender:'U',label,birthPlace:'Berlin',...extra}, rels:{parents:[],spouses:[],children:[]} });

test('place references show each person with event and German date or original partial year', () => {
  const data = [person('anna','Anna',{birthday:'31 DEC 1900',deathPlace:'Berlin',deathDate:'1978'}),person('bert','Bert')];
  const html=renderToStaticMarkup(<ResearchPlaceReferences data={data} place="Berlin" onPersonSelect={()=>{}}/>);
  expect(html).toContain('Anna im Stammbaum anzeigen');
  expect(html).toContain('Geburt · 31.12.1900');
  expect(html).toContain('Tod · 1978');
  expect(html).toContain('Bert im Stammbaum anzeigen');
  expect(html).toContain('Datum unbekannt');
});

test('multiple people are compactly grouped and unsafe names remain plain text', () => {
  const data=[person('one','<img src=x onerror=alert(1)>'),person('two','Bert'),person('three','Clara')];
  const html=renderToStaticMarkup(<ResearchPlaceReferences data={data} place="Berlin"/>);
  expect(html).toContain('Eine weitere Person');
  expect(html).toContain('Clara');
  expect(html).toContain('&lt;img');
  expect(html).not.toContain('<img');
  expect(html).not.toContain('<button');
});

test('unrelated or already located records are excluded', () => {
  const html=renderToStaticMarkup(<ResearchPlaceReferences data={[person('one','Anna',{birthLocation:{latitude:0,longitude:0}})]} place="Berlin"/>);
  expect(html).toBe('');
});
