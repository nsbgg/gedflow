import { expect, test } from 'bun:test';
import { parseGedcom } from '../src/utils/gedcom';
import { createGedcom } from '../src/utils/gedcom-export';
import { toCanonicalGenealogyTree } from '../src/domain/genealogy-model';
import { saveRelationship } from '../src/utils/relationship-editing';

const source = [
  '0 HEAD',
  '0 @a@ INDI', '1 NAME Parent A',
  '0 @b@ INDI', '1 NAME Parent B',
  '0 @family@ FAM', '1 HUSB @a@', '1 WIFE @b@',
  '1 MARR', '2 DATE 1 JAN 1990', '2 PLAC Berlin', '2 NOTE Marriage note', '2 SOUR @source@', '2 OBJE @media@',
  '1 DIV', '2 DATE 2 FEB 2000', '2 PLAC Hamburg', '2 NOTE Divorce note',
  '0 TRLR',
].join('\n');

// Other GEDCOM readers use the standard family records and may ignore extensions.
const standardRoundTrip = (data: ReturnType<typeof parseGedcom>) => toCanonicalGenealogyTree(parseGedcom(
  createGedcom(data).split(/\r?\n/).filter(line => !/^1 _GEDFLOW_/.test(line)).join('\n'),
)).relationships.find(relation => relation.type === 'partner')!;

test('standard GEDCOM family events retain imported places, notes, sources and media', () => {
  const restored = standardRoundTrip(parseGedcom(source));
  expect(restored.events).toContainEqual({ type: 'MARR', value: undefined, date: '1 JAN 1990', place: 'Berlin',
    notes: ['Marriage note'], sources: ['@source@'], media: ['@media@'] });
  expect(restored.events).toContainEqual({ type: 'DIV', value: undefined, date: '2 FEB 2000', place: 'Hamburg', notes: ['Divorce note'] });
});

test('changing to partnership does not restore old marriage or divorce status in standard GEDCOM', () => {
  const data = parseGedcom(source);
  const original = toCanonicalGenealogyTree(data).relationships.find(relation => relation.type === 'partner')!;
  const changed = saveRelationship(data, { ...original, subtype: 'partnership', startDate: undefined, endDate: undefined });
  expect(standardRoundTrip(changed).events).toEqual([]);
  // GedFlow still retains the historical facts in its lossless extension.
  expect(toCanonicalGenealogyTree(parseGedcom(createGedcom(changed))).relationships[0]!.events).toEqual(original.events);
});

test('edited and cleared status dates take precedence while other event details remain intact', () => {
  const data = parseGedcom(source);
  const original = toCanonicalGenealogyTree(data).relationships.find(relation => relation.type === 'partner')!;
  for (const date of ['3 MAR 2020', undefined]) {
    const changed = saveRelationship(data, { ...original, subtype: 'married', startDate: date, endDate: undefined });
    const restored = standardRoundTrip(changed);
    expect(restored.subtype).toBe('married');
    expect(restored.startDate).toBe(date);
    expect(restored.events).toHaveLength(1);
    expect(restored.events[0]).toMatchObject({ type: 'MARR', place: 'Berlin', notes: ['Marriage note'],
      sources: ['@source@'], media: ['@media@'] });
  }
});

test('changing an annulled relationship to partnership or marriage does not restore annulment', () => {
  const data = parseGedcom(source.replace('1 DIV', '1 ANUL'));
  const original = toCanonicalGenealogyTree(data).relationships.find(relation => relation.type === 'partner')!;
  for (const subtype of ['partnership', 'married']) {
    const changed = saveRelationship(data, { ...original, subtype, startDate: undefined, endDate: undefined });
    const restored = standardRoundTrip(changed);
    expect(restored.subtype).toBe(subtype === 'partnership' ? undefined : 'married');
    expect(restored.endDate).toBeUndefined();
    expect(restored.events.some(event => event.type === 'ANUL')).toBe(false);
  }
});

test('an unchanged annulment retains its original GEDCOM event and details', () => {
  const restored = standardRoundTrip(parseGedcom(source.replace('1 DIV', '1 ANUL')));
  expect(restored.events).toContainEqual({ type: 'ANUL', value: undefined, date: '2 FEB 2000', place: 'Hamburg', notes: ['Divorce note'] });
  expect(restored.events.some(event => event.type === 'DIV')).toBe(false);
});

test('an earlier engagement does not replace the imported marriage date', () => {
  const restored = standardRoundTrip(parseGedcom(source.replace('1 MARR', '1 ENGA\n2 DATE 1 JAN 1985\n1 MARR')));
  expect(restored.startDate).toBe('1 JAN 1990');
  expect(restored.events).toContainEqual({ type: 'ENGA', value: undefined, date: '1 JAN 1985' });
  expect(restored.events).toContainEqual({ type: 'MARR', value: undefined, date: '1 JAN 1990', place: 'Berlin',
    notes: ['Marriage note'], sources: ['@source@'], media: ['@media@'] });
});

test('an undated marriage does not inherit an earlier engagement date', () => {
  const data = parseGedcom(source.replace('1 MARR\n2 DATE 1 JAN 1990', '1 ENGA\n2 DATE 1 JAN 1985\n1 MARR'));
  const restored = standardRoundTrip(data);
  expect(restored.startDate).toBeUndefined();
  expect(restored.events).toContainEqual({ type: 'ENGA', value: undefined, date: '1 JAN 1985' });
  expect(restored.events.find(event => event.type === 'MARR')?.date).toBeUndefined();
});

test('an earlier annulment does not replace the explicit divorce date', () => {
  const data = parseGedcom(source.replace('1 DIV', '1 ANUL\n2 DATE 1 JAN 1995\n1 DIV'));
  const restored = standardRoundTrip(data);
  expect(restored.endDate).toBe('2 FEB 2000');
  expect(restored.events).toContainEqual({ type: 'DIV', value: undefined, date: '2 FEB 2000', place: 'Hamburg', notes: ['Divorce note'] });
});
