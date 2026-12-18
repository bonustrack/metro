import { describe, expect, test } from 'bun:test';
import { chatPartOf, chatReplyOf, fitReply } from '../src/chat.ts';
import { answersTo, chatAnswersOf, questionsOf } from '../src/chat-question.ts';

const option = (label: string, description = ''): Record<string, unknown> => ({ label, description });
const one = (question = 'Tea or coffee?', more: Record<string, unknown> = {}): Record<string, unknown> => ({ question, header: 'Drink', options: [option('Tea', 'Hot'), option('Coffee')], multiSelect: false, ...more });

describe('the questions an agent asks a person in a chat', () => {
  test('a question keeps its text, header, options and whether several answers count, and drops what Metro does not show', () => {
    expect(questionsOf([one('Tea or coffee?', { options: [{ ...option('Tea', 'Hot'), preview: '<b>x</b>' }, option('Coffee')], extra: 1 })])).toEqual([
      { question: 'Tea or coffee?', header: 'Drink', options: [{ label: 'Tea', description: 'Hot' }, { label: 'Coffee', description: '' }], multiSelect: false },
    ]);
    expect(questionsOf([one('Which?', { multiSelect: true, header: 7 })])?.[0]).toMatchObject({ multiSelect: true, header: '' });
  });

  test('anything that is not 1 to 4 different questions with 2 to 4 different options is refused whole', () => {
    const many = (n: number): unknown[] => Array.from({ length: n }, (_, i) => one(`Question ${String(i)}?`));
    expect(questionsOf(many(4))).toHaveLength(4);
    for (const bad of [undefined, null, 'x', {}, [], many(5), [one(), one()], [one('')], [one('   ')], [one('x'.repeat(1_001))], [null], ['x']]) expect(questionsOf(bad)).toBeNull();
    for (const options of [[], [option('A')], [option('A'), option('A')], [option('A'), option('')], [option('A'), option('x'.repeat(201))], [option('A'), 'B'], Array.from({ length: 5 }, (_, i) => option(String(i))), 'A,B'])
      expect(questionsOf([one('Q?', { options })])).toBeNull();
  });

  test('answers are a short text per question, and nothing else passes', () => {
    expect(chatAnswersOf({ 'Tea or coffee?': '  Tea ' })).toEqual({ 'Tea or coffee?': 'Tea' });
    for (const bad of [undefined, null, 'Tea', [], {}, { q: '' }, { q: '  ' }, { q: 7 }, { q: ['Tea'] }, { q: 'x'.repeat(2_001) }, { ['x'.repeat(1_001)]: 'a' }, { a: '1', b: '2', c: '3', d: '4', e: '5' }]) expect(chatAnswersOf(bad)).toBeNull();
  });

  test('answers count only when every question asked has one, and an answer to another question is left out', () => {
    const questions = questionsOf([one('A?'), one('B?')]);
    expect(answersTo(questions, { 'A?': 'Tea', 'B?': 'Coffee', 'C?': 'x' })).toEqual({ 'A?': 'Tea', 'B?': 'Coffee' });
    expect(answersTo(questions, { 'A?': 'Tea' })).toBeNull();
    expect(answersTo(questions, null)).toBeNull();
    expect(answersTo(null, { 'A?': 'Tea' })).toBeNull();
  });

  test('a question named like a property of every object is its own question, never the object', () => {
    const questions = questionsOf([one('__proto__'), one('constructor')]);
    expect(answersTo(questions, chatAnswersOf(JSON.parse('{"__proto__":"a","constructor":"b"}')))).toEqual(JSON.parse('{"__proto__":"a","constructor":"b"}'));
    expect(answersTo(questions, {})).toBeNull();
    expect(answersTo(questionsOf([one('toString')]), {})).toBeNull();
  });

  test('an approval part carries its questions and their answers through a saved reply, and a broken list leaves a plain approval', () => {
    const part = { type: 'approval', id: 'abcde', tool: 'AskUserQuestion', input: '{}', state: 'allowed', questions: [one()], answers: { 'Tea or coffee?': 'Tea', 'Other?': 'x' } };
    const kept = chatPartOf(part);
    expect(kept).toMatchObject({ state: 'allowed', questions: [{ question: 'Tea or coffee?' }], answers: { 'Tea or coffee?': 'Tea' } });
    expect(chatReplyOf({ parts: [part], state: 'done', error: null })?.parts[0]).toEqual(kept);
    expect(chatPartOf({ ...part, answers: undefined })).not.toHaveProperty('answers');
    const plain = chatPartOf({ ...part, questions: [one(), one()] });
    expect(plain).toMatchObject({ type: 'approval', tool: 'AskUserQuestion' });
    expect(plain).not.toHaveProperty('questions');
    expect(plain).not.toHaveProperty('answers');
  });

  test('a reply that must shrink keeps its questions', () => {
    const part = chatPartOf({ type: 'approval', id: 'abcde', tool: 'AskUserQuestion', input: 'x'.repeat(4_000), state: 'waiting', questions: [one()] });
    if (part === null) throw new Error('no part');
    const fitted = fitReply({ parts: [{ type: 'text', text: 'Hello' }, part], state: 'done', error: null }, 1_500);
    expect(fitted.parts.at(-1)).toMatchObject({ questions: [{ question: 'Tea or coffee?' }] });
  });
});
