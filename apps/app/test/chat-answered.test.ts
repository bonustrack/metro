import { describe, expect, test } from 'bun:test';
import type { ReplyState, SentModel } from '@metro-labs/core/chat';
import type { ReplyModels } from '@metro-labs/client/api/chat-reply-models';
import { toReplyModels } from '@metro-labs/client/api/chat-reply-models';
import type { ChatMessage } from '@metro-labs/client/api/chats';
import { answeredReplies, answeredWords, replySettling, type AnsweredBy, type OtherModel } from '../src/lib/chat-answered.ts';

const ASTRA: SentModel = { id: 'gpt-6.3-astra', name: 'GPT-6.3-Astra', provider: 'codex' };
const OPUS: SentModel = { id: 'claude-opus-5-5', name: 'Claude Opus 5.5', provider: 'anthropic' };

const base = { seq: 1, author: null, replyTo: null, answeredBy: null, text: null, files: [], model: null, reply: null, event: null };

const asked = (id: string, model: SentModel | null, at = 1): ChatMessage => ({ ...base, id, role: 'user', author: 'ann', text: 'hi', model, at });

const answer = (id: string, replyTo: string | null, state: ReplyState = 'done', at = 2): ChatMessage => ({ ...base, id, role: 'assistant', replyTo, at, reply: { parts: [{ type: 'text', text: 'ok' }], state, error: null } });

const used = (message: string, models: [string, string | null][], limited: string[] = []): ReplyModels => ({ message, used: models.map(([model, connection]) => ({ model, connection })), limited });

const byFallback = (other: OtherModel): string => other.fallback;

describe('which model answered a reply', () => {
  test('a reply answered by another model than the one its message was sent with says so, with the reason when a limit was hit', () => {
    const messages = [asked('m1', ASTRA), answer('r1', 'm1'), asked('m2', ASTRA), answer('r2', 'm2')];
    const found = answeredReplies(messages, [used('r1', [['claude-opus-5-5', 'conn0000002']]), used('r2', [['claude-opus-5-5', 'conn0000002'], ['gpt-6.3-astra', 'conn0000001']], ['gpt-6.3-astra'])]);
    expect(found.get('r1')).toEqual({ expected: ASTRA, others: [{ model: 'claude-opus-5-5', connection: 'conn0000002', fallback: 'claude-opus-5-5' }], partly: false, limited: false });
    expect(found.get('r2')).toMatchObject({ partly: true, limited: true });
    const name = (): string => 'Claude Opus 5.5';
    expect(answeredWords(found.get('r1') as AnsweredBy, name)).toBe('Answered by Claude Opus 5.5 instead of GPT-6.3-Astra.');
    expect(answeredWords(found.get('r2') as AnsweredBy, name)).toBe('Partly answered by Claude Opus 5.5 because GPT-6.3-Astra was at its limit.');
  });

  test('nothing is said when the model sent with answered, the message named no model, the reply did not end well, or it is a post', () => {
    const messages = [asked('m1', ASTRA), answer('r1', 'm1'), asked('m2', null), answer('r2', 'm2'), asked('m3', ASTRA), answer('r3', 'm3', 'error'), answer('p1', null), asked('m4', ASTRA), answer('r4', 'm4', 'stopped')];
    const opus = [['claude-opus-5-5', 'conn0000002']] as [string, string | null][];
    const found = answeredReplies(messages, [used('r1', [['gpt-6.3-astra', 'conn0000001'], ['gpt-6.3-astra', 'conn0000003']]), used('r2', opus), used('r3', opus), used('p1', opus), used('r4', opus), used('gone', opus)]);
    expect([...found.keys()]).toEqual([]);
    expect(answeredReplies(messages, []).size).toBe(0);
  });

  test('a model sent before in the chat names the one that answered when no list does, the same model through two accounts counts once, and an account is kept when one is known', () => {
    const messages = [asked('m0', OPUS), answer('r0', 'm0'), asked('m1', ASTRA), answer('r1', 'm1')];
    const found = answeredReplies(messages, [used('r1', [['claude-opus-5-5', null], ['claude-opus-5-5', 'conn0000002'], ['z-ai/glm-5.3', 'conn0000004']])]);
    const one = found.get('r1') as AnsweredBy;
    expect(one.others).toEqual([
      { model: 'claude-opus-5-5', connection: 'conn0000002', fallback: 'Claude Opus 5.5' },
      { model: 'z-ai/glm-5.3', connection: 'conn0000004', fallback: 'z-ai/glm-5.3' },
    ]);
    expect(answeredWords(one, byFallback)).toBe('Answered by Claude Opus 5.5 and z-ai/glm-5.3 instead of GPT-6.3-Astra.');
  });

  test('a model whose name reads like the one sent with is shown by its id, so the line never says a model answered instead of itself', () => {
    const messages = [asked('m1', OPUS), answer('r1', 'm1')];
    const one = answeredReplies(messages, [used('r1', [['anthropic/claude-opus-5.5', 'conn0000005']])]).get('r1') as AnsweredBy;
    expect(answeredWords(one, () => 'Claude Opus 5.5')).toBe('Answered by anthropic/claude-opus-5.5 instead of Claude Opus 5.5.');
  });

  test('the page reads what api.metro.box sends and drops anything it cannot use; an older api sends nothing', () => {
    expect(toReplyModels(undefined)).toEqual([]);
    expect(toReplyModels('nope')).toEqual([]);
    const read = toReplyModels([{ message: 'r1', used: [{ model: 'gpt-6.3-astra', connection: 'conn0000001' }, { model: '' }, 'x', { model: 'claude-opus-5-5' }], limited: ['gpt-6.3-astra', 7, ''] }, { message: 'r2', used: [] }, { used: [{ model: 'm' }] }, null]);
    expect(read).toEqual([{ message: 'r1', used: [{ model: 'gpt-6.3-astra', connection: 'conn0000001' }, { model: 'claude-opus-5-5', connection: null }], limited: ['gpt-6.3-astra'] }]);
  });

  test('the page asks again soon only while its newest reply is fresh and has no models yet', () => {
    const messages = [asked('m1', ASTRA, 1_000), answer('r1', 'm1', 'done', 2_000)];
    expect(replySettling({ messages, replyModels: [] }, 2_000 + 5_000)).toBe(true);
    expect(replySettling({ messages, replyModels: [used('r1', [['gpt-6.3-astra', null]])] }, 2_000 + 5_000)).toBe(false);
    expect(replySettling({ messages, replyModels: [] }, 2_000 + 20_000)).toBe(false);
    expect(replySettling({ messages, replyModels: [] }, 2_000 - 20_000)).toBe(false);
    expect(replySettling({ messages: [asked('m1', ASTRA, 1_000)], replyModels: [] }, 1_500)).toBe(false);
    expect(replySettling(undefined, 0)).toBe(false);
  });
});
