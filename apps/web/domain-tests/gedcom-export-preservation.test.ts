import { expect, test } from 'bun:test';
import { parseGedcom } from '../src/utils/gedcom';
import { createGedcom } from '../src/utils/gedcom-export';
import { toCanonicalGenealogyTree } from '../src/domain/genealogy-model';

test('GEDCOM export retains imported custom tags and their original child structure without copying obsolete facts', () => {
  const people = parseGedcom([
    '0 @source-person@ INDI', '1 NAME Old /Name/', '1 SEX F',
    '1 BIRT', '2 DATE 1980',
    '1 _SYNTHETIC_KEEP original custom value', '2 _DETAIL nested value', '3 CONT another line',
    '1 _SYNTHETIC_KEEP second value', '2 TYPE alternate', '0 TRLR',
  ].join('\n'));
  people[0]!.data.names[0].value = 'Current /Name/';
  people[0]!.data.events[0].date = '1981';
  const output = createGedcom(people);
  const restored = parseGedcom(output);
  expect(restored[0]!.data.customTags._SYNTHETIC_KEEP).toEqual(['original custom value', 'second value']);
  expect(output).toContain('1 _SYNTHETIC_KEEP original custom value\r\n2 _DETAIL nested value\r\n3 CONT another line');
  expect(output).toContain('1 _SYNTHETIC_KEEP second value\r\n2 TYPE alternate');
  expect(restored[0]!.data.names.map((name: { value: string }) => name.value)).toEqual(['Current /Name/']);
  expect(restored[0]!.data.events).toContainEqual({ type: 'BIRT', value: undefined, date: '1981' });
  expect(output.match(/^1 BIRT$/gm)).toHaveLength(1);
});

test('GEDCOM export preserves person note line breaks and blank lines as note content', () => {
  const people = parseGedcom('0 @person@ INDI\n1 NAME Note /Owner/\n0 TRLR');
  people[0]!.data.notes = ['\nFirst line\n\n0 @fake@ INDI\nLast line\n'];
  const output = createGedcom(people);
  const restored = parseGedcom(output);
  expect(restored).toHaveLength(1);
  expect(restored[0]!.data.notes).toEqual(['\nFirst line\n\n0 @fake@ INDI\nLast line\n']);
  expect(output).toContain('2 CONT 0 @fake@ INDI');
});

test('person and family event notes retain CONT and CONC at their own scope', () => {
  const people = parseGedcom([
    '0 @a@ INDI', '1 NAME Parent /A/', '1 NOTE Person note', '2 CONT continuation',
    '1 BIRT', '2 DATE 1980', '2 NOTE Event first', '3 CONT Event second', '3 CONC  joined',
    '1 _CUSTOM opaque', '2 CONT Not a person-note continuation',
    '0 @b@ INDI', '1 NAME Parent /B/',
    '0 @family@ FAM', '1 HUSB @a@', '1 WIFE @b@', '1 MARR', '2 DATE 2000',
    '2 NOTE Family event first', '3 CONT Family event second', '0 TRLR',
  ].join('\n'));
  const restored = parseGedcom(createGedcom(people));
  expect(restored[0]!.data.notes).toEqual(['Person note\ncontinuation']);
  expect(restored[0]!.data.events[0].notes).toEqual(['Event first\nEvent second joined']);
  const standard = createGedcom(people).split(/\r?\n/).filter(line => !/^1 _GEDFLOW_/.test(line)).join('\n');
  expect(toCanonicalGenealogyTree(parseGedcom(standard)).relationships[0]!.events[0]).toMatchObject({
    type: 'MARR', notes: ['Family event first\nFamily event second'],
  });
});

test('edited custom values replace original raw values and malformed raw lines cannot inject records', () => {
  const people = parseGedcom([
    '0 @person@ INDI', '1 NAME Safe /Person/', '1 _CUSTOM previous value', '2 _CHILD previous child',
    '1 _GEDFLOW_GENDER NB', '0 TRLR',
  ].join('\n'));
  people[0]!.data.customTags._CUSTOM = ['current value\n0 @fake@ INDI'];
  people[0]!.data.customTags['_BAD\n0 @fake@ INDI'] = ['injection'];
  people[0]!.data.rawGedcom.push('1 _INJECTED top\n0 @fake@ INDI');
  people[0]!.data.customTags._INJECTED = ['top'];
  const output = createGedcom(people);
  expect(parseGedcom(output)).toHaveLength(1);
  expect(output).toContain('1 _CUSTOM current value 0 @fake@ INDI');
  expect(output).not.toContain('previous value');
  expect(output).not.toContain('previous child');
  expect(output).not.toContain('_BAD');
  expect(output.match(/^1 _GEDFLOW_GENDER /gm)).toHaveLength(1);
});

test('opaque custom values keep significant surrounding whitespace through export', () => {
  const people = parseGedcom('0 @person@ INDI\n1 NAME Safe\n1 _CUSTOM  indented \n2 TYPE  child value \n0 TRLR');
  const output = createGedcom(people);
  expect(parseGedcom(output)[0]!.data.customTags._CUSTOM).toEqual([' indented ']);
  expect(output).toContain('2 TYPE  child value ');
});

test('editing a top-level custom value does not lose it when the same tag also appears below another tag', () => {
  const people = parseGedcom([
    '0 @person@ INDI', '1 NAME Safe', '1 _TOP root', '2 _EDIT nested', '1 _EDIT old top', '0 TRLR',
  ].join('\n'));
  people[0]!.data.customTags._EDIT = ['nested', 'edited top'];
  const output = createGedcom(people);
  expect(output).toContain('1 _TOP root\r\n2 _EDIT nested');
  expect(output).toContain('1 _EDIT edited top');
  expect(parseGedcom(output)[0]!.data.customTags._EDIT).toEqual(['nested', 'edited top']);
  expect(output).not.toContain('old top');
});
