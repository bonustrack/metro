import { describe, expect, test } from 'bun:test';
import type { ChatPart } from '@metro-labs/core/chat';
import type { ChatQuestion } from '@metro-labs/core/chat-question';
import { answerOf, answersAtOnce, answersOf, answerTo, askedWords, isAsked, NO_PICK, pickLabel, pickOther, questionName, waitingQuestion } from '../src/lib/chat-question.ts';

const single: ChatQuestion = { question: 'Tea or coffee?', header: 'Drink', options: [{ label: 'Tea', description: '' }, { label: 'Coffee', description: '' }], multiSelect: false };
const multi: ChatQuestion = { question: 'Which toppings?', header: '', options: [{ label: 'Milk', description: '' }, { label: 'Sugar', description: '' }, { label: 'Honey', description: '' }], multiSelect: true };
const asked = (id: string, state: 'waiting' | 'allowed' | 'denied'): ChatPart => ({ type: 'approval', id, tool: 'AskUserQuestion', input: '', state, questions: [single] });

describe('answering a question the agent asks in a chat', () => {
  test('one choice replaces the last one and drops a typed answer; several choices toggle and keep it', () => {
    expect(pickLabel(single, { labels: ['Tea'], other: 'Water' }, 'Coffee')).toEqual({ labels: ['Coffee'], other: null });
    expect(pickLabel(multi, { labels: ['Milk'], other: 'Jam' }, 'Honey')).toEqual({ labels: ['Milk', 'Honey'], other: 'Jam' });
    expect(pickLabel(multi, { labels: ['Milk', 'Honey'], other: null }, 'Milk')).toEqual({ labels: ['Honey'], other: null });
  });

  test('a typed answer replaces the one choice, and joins several', () => {
    expect(pickOther(single, { labels: ['Tea'], other: null }, 'Water')).toEqual({ labels: [], other: 'Water' });
    expect(pickOther(single, { labels: ['Tea'], other: null }, null)).toEqual({ labels: ['Tea'], other: null });
    expect(pickOther(multi, { labels: ['Milk'], other: null }, 'Jam')).toEqual({ labels: ['Milk'], other: 'Jam' });
    expect(pickOther(multi, { labels: ['Milk'], other: 'Jam' }, null)).toEqual({ labels: ['Milk'], other: null });
  });

  test('the answer is the labels in the order the agent listed them, then the typed text; nothing picked is no answer', () => {
    expect(answerOf(multi, { labels: ['Honey', 'Milk'], other: '  a spoon\nof jam ' })).toBe('Milk, Honey, a spoon of jam');
    expect(answerOf(single, { labels: ['Tea'], other: null })).toBe('Tea');
    expect(answerOf(single, NO_PICK)).toBeNull();
    expect(answerOf(single, { labels: [], other: '   ' })).toBeNull();
    expect(answerOf(single, { labels: ['Not listed'], other: null })).toBeNull();
    expect(answerOf(single, { labels: [], other: 'x'.repeat(3_000) })).toHaveLength(2_000);
  });

  test('the answers go only when every question has one, keyed by the question text', () => {
    expect(answersOf([single, multi], [{ labels: ['Tea'], other: null }, { labels: ['Sugar'], other: null }])).toEqual({ 'Tea or coffee?': 'Tea', 'Which toppings?': 'Sugar' });
    expect(answersOf([single, multi], [{ labels: ['Tea'], other: null }, NO_PICK])).toBeNull();
    expect(answersOf([single, multi], [{ labels: ['Tea'], other: null }])).toBeNull();
  });

  test('only one question with one choice answers at the first click', () => {
    expect(answersAtOnce([single])).toBe(true);
    expect(answersAtOnce([multi])).toBe(false);
    expect(answersAtOnce([single, multi])).toBe(false);
    expect(answersAtOnce([])).toBe(false);
  });

  test('the card is for the last question still waiting; an approval without questions is not one', () => {
    const plain: ChatPart = { type: 'approval', id: 'p', tool: 'Bash', input: '', state: 'waiting' };
    expect(isAsked(plain)).toBe(false);
    expect(waitingQuestion([plain, asked('a', 'allowed'), { type: 'text', text: 'x' }])).toBeNull();
    expect(waitingQuestion([asked('a', 'waiting'), asked('b', 'denied'), asked('c', 'waiting'), plain])?.id).toBe('c');
  });

  test('a question without a header gets a number, and the words follow the state', () => {
    expect([questionName(single, 0), questionName(multi, 1)]).toEqual(['Drink', 'Question 2']);
    expect([askedWords({ state: 'allowed' }, false, true), askedWords({ state: 'denied' }, false, true), askedWords({ state: 'waiting' }, true, false), askedWords({ state: 'waiting' }, false, true)]).toEqual(['Answered.', 'Not answered.', 'Waiting for an answer.', 'No answer was given.']);
  });

  test('an answer is read only from what was answered, never from the object itself', () => {
    expect(answerTo({ 'Tea or coffee?': 'Tea' }, 'Tea or coffee?')).toBe('Tea');
    expect(answerTo({ 'Tea or coffee?': 'Tea' }, 'constructor')).toBeNull();
    expect(answerTo(undefined, 'Tea or coffee?')).toBeNull();
  });
});
