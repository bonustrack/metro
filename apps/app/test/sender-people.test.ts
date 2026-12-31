import { describe, expect, test } from 'bun:test';
import { entriesOf, senderPeople, withoutPerson, withPerson } from '../src/lib/sender-people.ts';
import { namesList } from '../src/lib/rule-sentence.ts';

const CARDS = [
  { id: '111', name: 'Less', handle: '@lessbt' },
  { id: '222', name: 'Silvan', handle: '@silvan_k' },
  { id: '333', handle: '@fabien' },
];

describe('adding and removing people', () => {
  test('a star is not a person', () => {
    expect(entriesOf(['*', '111'])).toEqual(['111']);
    expect(entriesOf(['*'])).toEqual([]);
  });

  test('a new id is trimmed and added once, whatever its case', () => {
    expect(withPerson(['111'], ' 222 ')).toEqual(['111', '222']);
    expect(withPerson(['Andy@Anderra.ch'], 'andy@anderra.ch')).toBeNull();
    expect(withPerson(['111'], '   ')).toBeNull();
  });

  test('removing someone leaves the others', () => {
    expect(withoutPerson(['111', '222'], '222')).toEqual(['111']);
    expect(withoutPerson(['111'], '222')).toEqual(['111']);
  });
});

describe('the people list', () => {
  test('names come from the profiles, then the handle, then the id, with the raw id under a name', () => {
    expect(senderPeople(['111', '333', '999'], CARDS).map((p) => [p.title, p.subtitle])).toEqual([
      ['Less', '@lessbt · 111'],
      ['@fabien', '333'],
      ['999', null],
    ]);
  });

  test('a domain reads as anyone at it', () => {
    const [domain] = senderPeople(['@anderra.ch', '111'], []);
    expect([domain?.title, domain?.subtitle]).toEqual(['@anderra.ch', 'Anyone with an address at anderra.ch']);
  });
});

test('names are listed in plain words', () => {
  expect(namesList(['Less'])).toBe('Less');
  expect(namesList(['Less', 'Silvan'])).toBe('Less and Silvan');
  expect(namesList(['Less', 'Silvan', 'Andy'])).toBe('Less, Silvan and Andy');
});
