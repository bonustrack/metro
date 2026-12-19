import { describe, expect, test } from 'bun:test';
import type { ReplyState, SentModel } from '@metro-labs/core/chat';
import type { HeldModel, ReplyModels } from '@metro-labs/client/api/chat-reply-models';
import { toReplyModels } from '@metro-labs/client/api/chat-reply-models';
import type { ChatMessage } from '@metro-labs/client/api/chats';
import { answeredReplies, answeredWords, replySettling, type AnsweredBy, type OtherModel } from '../src/lib/chat-answered.ts';
import { timeOf } from '../src/lib/chat-words.ts';

const ASTRA: SentModel = { id: 'gpt-6.3-astra', name: 'GPT-6.3-Astra', provider: 'codex' };
const OPUS: SentModel = { id: 'claude-opus-5-5', name: 'Claude Opus 5.5', provider: 'anthropic' };

const base = { seq: 1, author: null, replyTo: null, answeredBy: null, text: null, files: [], model: null, reply: null, event: null };

const asked = (id: string, model: SentModel | null, at = 1): ChatMessage => ({ ...base, id, role: 'user', author: 'ann', text: 'hi', model, at });

const answer = (id: string, replyTo: string | null, state: ReplyState = 'done', at = 2): ChatMessage => ({ ...base, id, role: 'assistant', replyTo, at, reply: { parts: [{ type: 'text', text: 'ok' }], state, error: null } });

const used = (message: string, models: [string, string | null][], limited: string[] = [], held: HeldModel[] = []): ReplyModels => ({ message, used: models.map(([model, connection]) => ({ model, connection })), limited, held });

const byFallback = (other: OtherModel): string => other.fallback;

describe('which model answered a reply', () => {
  test('a reply answered by another model than the one its message was sent with says so, with the reason when a limit was hit', () => {
    const messages = [asked('m1', ASTRA), answer('r1', 'm1'), asked('m2', ASTRA), answer('r2', 'm2')];
    const found = answeredReplies(messages, [used('r1', [['claude-opus-5-5', 'conn0000002']]), used('r2', [['claude-opus-5-5', 'conn0000002'], ['gpt-6.3-astra', 'conn0000001']], ['gpt-6.3-astra'])]);
    expect(found.get('r1')).toEqual({ expected: ASTRA, others: [{ model: 'claude-opus-5-5', connection: 'conn0000002', fallback: 'claude-opus-5-5' }], partly: false, limited: false, held: null, at: 2 });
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

  test('a model sent before in the chat names the one that answered when no list does, the same model through two accounts counts once, an account is kept when one is known, and two models shown by the same name are named once', () => {
    const messages = [asked('m0', OPUS), answer('r0', 'm0'), asked('m1', ASTRA), answer('r1', 'm1')];
    const found = answeredReplies(messages, [used('r1', [['claude-opus-5-5', null], ['claude-opus-5-5', 'conn0000002'], ['z-ai/glm-5.3', 'conn0000004']])]);
    const one = found.get('r1') as AnsweredBy;
    expect(one.others).toEqual([
      { model: 'claude-opus-5-5', connection: 'conn0000002', fallback: 'Claude Opus 5.5' },
      { model: 'z-ai/glm-5.3', connection: 'conn0000004', fallback: 'z-ai/glm-5.3' },
    ]);
    expect(answeredWords(one, byFallback)).toBe('Answered by Claude Opus 5.5 and z-ai/glm-5.3 instead of GPT-6.3-Astra.');
    expect(answeredWords(one, () => 'Claude Opus 5.5')).toBe('Answered by Claude Opus 5.5 instead of GPT-6.3-Astra.');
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
    expect(read).toEqual([{ message: 'r1', used: [{ model: 'gpt-6.3-astra', connection: 'conn0000001' }, { model: 'claude-opus-5-5', connection: null }], limited: ['gpt-6.3-astra'], held: [] }]);
    const held = toReplyModels([{ message: 'r1', used: [{ model: 'claude-opus-5-5' }], limited: [], held: [{ model: 'gpt-6.3-astra', until: 1_800_000_000_000, kind: 'limit' }, { model: 'gpt-6.3-astra', until: 'soon', kind: 'sign-in' }, { model: 'x', until: 5, kind: 'later' }, { model: '', kind: 'limit' }, 7] }]);
    expect(held[0]?.held).toEqual([
      { model: 'gpt-6.3-astra', until: 1_800_000_000_000, kind: 'limit' },
      { model: 'gpt-6.3-astra', until: null, kind: 'sign-in' },
    ]);
  });

  test('a model held through the reply gives the reason, with the time it comes back: the time alone on the same day, else the day too', () => {
    const at = new Date(2026, 11, 19, 12, 0).getTime();
    const later = new Date(2026, 11, 19, 15, 30).getTime();
    const monday = new Date(2026, 11, 21, 9, 0).getTime();
    const messages = [asked('m1', ASTRA, at - 5_000), answer('r1', 'm1', 'done', at)];
    const opus = [['claude-opus-5-5', 'conn0000002']] as [string, string | null][];
    const words = (limited: string[], held: HeldModel[]): string => answeredWords(answeredReplies(messages, [used('r1', opus, limited, held)]).get('r1') as AnsweredBy, () => 'Claude Opus 5.5');
    const limit = (until: number | null): HeldModel => ({ model: 'gpt-6.3-astra', until, kind: 'limit' });
    expect(words([], [limit(later)])).toMatch(/^Answered by Claude Opus 5\.5 because GPT-6\.3-Astra was at its limit until 15.30\.$/);
    expect(words([], [limit(later)])).toBe(`Answered by Claude Opus 5.5 because GPT-6.3-Astra was at its limit until ${timeOf(later)}.`);
    const day = new Date(monday).toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' });
    expect(day).toContain('21');
    expect(words(['gpt-6.3-astra'], [limit(monday)])).toBe(`Answered by Claude Opus 5.5 because GPT-6.3-Astra was at its limit until ${day}, ${timeOf(monday)}.`);
    expect(words([], [limit(null)])).toBe('Answered by Claude Opus 5.5 because GPT-6.3-Astra was at its limit.');
    expect(words(['gpt-6.3-astra'], [])).toBe('Answered by Claude Opus 5.5 because GPT-6.3-Astra was at its limit.');
    expect(words([], [{ model: 'gpt-6.3-astra', until: later, kind: 'sign-in' }])).toBe('Answered by Claude Opus 5.5 because the account of GPT-6.3-Astra needed a new sign-in.');
    expect(words([], [{ model: 'gpt-6.3-astra', until: later, kind: 'error' }])).toBe('Answered by Claude Opus 5.5 instead of GPT-6.3-Astra.');
    expect(words([], [{ ...limit(later), model: 'claude-opus-5-5' }])).toBe('Answered by Claude Opus 5.5 instead of GPT-6.3-Astra.');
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
