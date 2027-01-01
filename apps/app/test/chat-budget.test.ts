import { describe, expect, test } from 'bun:test';
import { budgetChoices, budgetHold, budgetLabel, budgetWords } from '../src/lib/chat-budget.ts';

describe('the budget of a chat with several agents', () => {
  test('says above the message box why nobody answers once it is spent, and how to get an answer', () => {
    const of = (limit: number, spent: number) => budgetHold({ limit, spent, estimated: false, own: true });
    expect(of(5, 4.99)).toBeNull();
    expect(of(5, 5)).toBe('The budget of this chat is spent. Mention an agent to get an answer.');
    expect(of(0, 0)).toBe('Agents answer here only when you mention them.');
  });

  test('says what was spent, and about when part of it is an estimate', () => {
    expect(budgetWords({ limit: 5, spent: 0.42, estimated: false, own: false })).toBe('$0.42 of $5 a day');
    expect(budgetWords({ limit: 2.5, spent: 1, estimated: true, own: true })).toBe('about $1.00 of $2.50 a day');
  });

  test('offers a few amounts with the one in use, and the amount a person types', () => {
    expect(budgetChoices(5, '')).toEqual([0, 1, 5, 20, 100]);
    expect(budgetChoices(12, ' ')).toEqual([0, 1, 5, 12, 20, 100]);
    expect(budgetChoices(5, '$7,50')).toEqual([7.5]);
    expect(['many', '-1', '10001', '1.234'].map((typed) => budgetChoices(5, typed))).toEqual([[], [], [], []]);
    expect([0, 20, 7.5].map(budgetLabel)).toEqual(['Only when addressed', '$20 a day', '$7.50 a day']);
  });
});
