import { expect, test } from 'bun:test';
import { createGedflowJson, parseGedflowJson } from '../src/utils/gedflow-json';
import { createGedcom } from '../src/utils/gedcom-export';
import { parseGedcom } from '../src/utils/gedcom';
import type { Datum } from '../src/types/data';

const person = (data: Record<string, unknown> = {}): Datum => ({ id: 'p', data: { gender: 'U', label: 'Example', ...data }, rels: { parents: [], spouses: [], children: [] } });

test('explicit life states survive canonical JSON and GEDCOM without conflating unknown with living', () => {
  for (const lifeStatus of ['living', 'unknown', 'deceased'] as const) {
    const data = [person({ lifeStatus, living: true })];
    const document = createGedflowJson(data);
    expect(document.people[0]).toMatchObject({ lifeStatus });
    expect((document.people[0] as { isLiving?: boolean }).isLiving).toBe(lifeStatus === 'unknown' ? undefined : lifeStatus === 'living');
    const json = parseGedflowJson(JSON.parse(JSON.stringify(document)))[0]!;
    expect(json.data.lifeStatus).toBe(lifeStatus);
    expect(json.data.living).toBe(lifeStatus === 'unknown' ? undefined : lifeStatus === 'living');
    const gedcom = parseGedcom(createGedcom(data))[0]!;
    expect(gedcom.data.lifeStatus).toBe(lifeStatus);
    expect(gedcom.data.living).toBe(lifeStatus === 'unknown' ? undefined : lifeStatus === 'living');
  }
});

test('automatic and legacy boolean statuses remain distinct through interchange', () => {
  for (const living of [undefined, true, false]) {
    const data = [person(living === undefined ? {} : { living })];
    for (const restored of [parseGedflowJson(JSON.parse(JSON.stringify(createGedflowJson(data))))[0]!, parseGedcom(createGedcom(data))[0]!]) {
      expect(restored.data.lifeStatus).toBeUndefined();
      expect(restored.data.living).toBe(living);
    }
  }
});

test('canonical top-level life status overrides stale raw metadata and rejects invalid values', () => {
  const document = createGedflowJson([person({ lifeStatus: 'deceased', living: false })]);
  const imported = structuredClone(document) as any;
  imported.people[0].lifeStatus = 'unknown';
  const restored = parseGedflowJson(imported)[0]!;
  expect(restored.data.lifeStatus).toBe('unknown');
  expect(restored.data.living).toBeUndefined();
  imported.people[0].lifeStatus = 'not-a-status';
  expect(() => parseGedflowJson(imported)).toThrow('Invalid GedFlow JSON');
});

test('GEDCOM life-status extensions validate values and explicit selection wins in either tag order', () => {
  for (const tags of ['1 _GEDFLOW_LIFE_STATUS unknown\n1 _GEDFLOW_LIVING N', '1 _GEDFLOW_LIVING N\n1 _GEDFLOW_LIFE_STATUS unknown']) {
    const restored = parseGedcom(`0 HEAD\n0 @I1@ INDI\n1 NAME Example\n${tags}\n0 TRLR`)[0]!;
    expect(restored.data.lifeStatus).toBe('unknown');
    expect(restored.data.living).toBeUndefined();
  }
  for (const tag of ['_GEDFLOW_LIFE_STATUS invalid', '_GEDFLOW_LIVING invalid']) {
    expect(() => parseGedcom(`0 HEAD\n0 @I1@ INDI\n1 ${tag}\n0 TRLR`)).toThrow('Invalid GEDCOM');
  }
});
