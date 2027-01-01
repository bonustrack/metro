import { describe, expect, test } from 'bun:test';
import type { ChatPart } from '@metro-labs/core/chat';
import { toChannel, type ChannelAgent } from '@metro-labs/client/api/chat-channel';
import { toChat, type ChatMessage, type ChatPage } from '@metro-labs/client/api/chats';
import { busyAgents, isChannel, joinTalks, namesWords, pageFor, quietCount, quietWords, showsPost, threadOf, workerAgent, workingAgents, workingWords, writerOf, type AgentTalk } from '../src/lib/chat-channel-view.ts';
import type { Conversation } from '../src/lib/chat-conversation.ts';
import { pendingRun } from '../src/lib/chat-order.ts';

const said = (id: string, seq: number, extra: Partial<ChatMessage> = {}): ChatMessage => ({ id, seq, role: 'user', author: 'ann', replyTo: null, answeredBy: null, at: seq, text: id, files: [], model: null, reply: null, event: null, ...extra });
const reply = (id: string, seq: number, agent: string, replyTo: string | null, parts: ChatPart[] = [{ type: 'text', text: id }]): ChatMessage => said(id, seq, { role: 'assistant', author: null, agent, replyTo, text: null, reply: { parts, state: 'done', error: null } });
const seat = (id: string, read = 0, working = false): ChannelAgent => ({ id, read, working });

function pageOf(messages: ChatMessage[], agents: ChannelAgent[]): ChatPage {
  const ids = agents.map((agent) => agent.id);
  const channel = ids.length > 1 ? toChannel({ agents, budget: { limit: 5, spent: 0 } }) : null;
  return { chat: toChat({ id: 'c', agent: ids[0], agents: ids }), messages, people: [], ticket: 't', watch: 'w', rev: null, base: null, spend: null, models: [], replyModels: [], channel, place: null };
}

const ids = (messages: readonly ChatMessage[]): string[] => messages.map((message) => message.id);

describe('the part of a channel that one agent answers', () => {
  const messages = [
    said('both', 1, { asked: { nova: 'n1', rex: null } }),
    reply('n1', 2, 'nova', 'both'),
    said('nobody', 3, { asked: {} }),
    said('rex-only', 4, { asked: { rex: null } }),
    said('aside', 5, { aside: true }),
    reply('own', 6, 'nova', null),
  ];
  const page = pageOf(messages, [seat('nova'), seat('rex')]);

  test('is what it was asked and what it wrote, with its own answer to each message', () => {
    expect(ids(pageFor(page, 'nova').messages)).toEqual(['both', 'n1', 'own']);
    expect(ids(pageFor(page, 'rex').messages)).toEqual(['both', 'rex-only']);
    expect(pendingRun(pageFor(page, 'nova').messages)).toEqual([]);
    expect(ids(pendingRun(pageFor(page, 'rex').messages))).toEqual(['both', 'rex-only']);
    expect(busyAgents(page)).toEqual(['rex']);
  });

  test('an agent whose run the server tells of is busy too, and a chat with one agent is its whole page', () => {
    expect(busyAgents(pageOf(messages, [seat('nova', 0, true), seat('rex')]))).toEqual(['nova', 'rex']);
    const alone = pageOf([said('a', 1)], [seat('nova')]);
    expect(isChannel(alone.chat)).toBe(false);
    expect(pageFor(alone, 'nova')).toBe(alone);
    expect(busyAgents(alone)).toEqual(['nova']);
  });

  test('the writer of a message is its agent, the agent another chat wrote to, or the chat agent of an old row', () => {
    expect(writerOf(reply('r', 1, 'rex', null), 'nova')).toBe('rex');
    expect(writerOf(said('v', 1, { via: 'other', asked: { rex: null } }), 'nova')).toBe('rex');
    expect(writerOf(said('old', 1), 'nova')).toBe('nova');
  });

  test('a message shows whom it replies to, and is settled once every agent it asked answered', () => {
    const asks = said('asks', 7, { repliesTo: 'n1', asked: { nova: 'n2', rex: null } });
    const thread = threadOf([...messages, asks], 'nova', (agent) => ({ name: agent.toUpperCase(), seed: agent, avatar: null }));
    expect(thread.to(asks)).toBe('NOVA');
    expect(thread.to(said('gone', 8, { repliesTo: 'not-read' }))).toBeUndefined();
    expect(thread.to(said('plain', 8))).toBeUndefined();
    expect(thread.settled(asks)).toBe(false);
    expect(thread.settled({ ...asks, asked: { nova: 'n2', rex: 'r2' } })).toBe(true);
    expect(thread.settled(said('nobody', 9, { asked: {} }))).toBe(true);
  });
});

describe('the quiet line of a channel', () => {
  const open = said('open', 7, { asked: {} });
  test('shows once every agent read the last message and none works or answered', () => {
    expect(quietCount(pageOf([open], [seat('nova', 7), seat('rex', 9)]))).toBe(2);
    expect(quietCount(pageOf([open], [seat('nova', 7), seat('rex', 6)]))).toBe(0);
    expect(quietCount(pageOf([open], [seat('nova', 7), seat('rex', 7, true)]))).toBe(0);
    expect(quietCount(pageOf([open, reply('n', 8, 'nova', null)], [seat('nova', 8), seat('rex', 8)]))).toBe(0);
    expect(quietCount(pageOf([said('to-rex', 7, { asked: { rex: null } })], [seat('nova', 7), seat('rex', 7)]))).toBe(0);
    expect(quietCount(pageOf([said('aside', 7, { aside: true })], [seat('nova', 7), seat('rex', 7)]))).toBe(0);
    expect(quietCount(pageOf([said('alone', 7)], [seat('nova', 7)]))).toBe(0);
  });

  test('its words, and the words for who works', () => {
    expect(quietWords(3)).toBe('Read by 3 agents, no reply');
    expect(quietWords(1)).toBe('Read by 1 agent, no reply');
    expect(namesWords([])).toBe('');
    expect(workingWords(['Nova'])).toBe('Nova is working');
    expect(workingWords(['Nova', 'Rex'])).toBe('Nova and Rex are working');
    expect(workingWords(['A', 'B', 'C', 'D'])).toBe('A, B, C and D are working');
    expect(workingWords(['A', 'B', 'C', 'D', 'E'])).toBe('A, B, C and 2 others are working');
  });
});

describe('the talks of a channel as one conversation', () => {
  const stopped: string[] = [];
  const worker = (id: string): ChatPart => ({ type: 'tool', id, name: 'Agent', input: '{"description":"Dig"}', result: null, ok: null });
  const talkOf = (agent: string, watched: boolean, parts: ChatPart[], extra: Partial<Conversation> = {}): AgentTalk => ({
    agent,
    talk: {
      host: `${agent}.host`,
      reads: false,
      asker: null,
      status: undefined,
      queue: false,
      reply: { live: { phase: watched ? 'live' : 'idle', parts, state: null, error: null, delivery: 'pending', again: 'send', answers: [] }, stopping: false, stopError: null, stop: () => undefined },
      watched,
      last: true,
      nowAfter: 'm',
      waiting: ['m'],
      resends: 0,
      liveAfter: 'm',
      liveSince: null,
      actions: { send: () => Promise.resolve(), decide: () => Promise.resolve(''), answer: () => Promise.resolve(), answerPost: () => Promise.resolve(), retry: () => Promise.resolve() },
      workers: [],
      shown: { messages: [], keyOf: (id: string) => id },
      live: { view: null, post: null, stop: null, stopWorker: (id) => { stopped.push(`${agent}:${id}`); } },
      post: null,
      ...extra,
    },
  });
  const send = (): Promise<void> => Promise.resolve();

  test('keep every live part, one place for the workers, and stop a worker on the agent that runs it', () => {
    const nova = talkOf('nova', false, []);
    const running = { id: 'w1', title: 'Dig', task: null, state: 'working' as const, progress: '', at: 1, since: 1, ended: null, tokens: null, under: null, result: null, agent: null };
    const rex = talkOf('rex', true, [{ type: 'text', text: 'Hi' }, worker('w1')], { workers: [running] });
    const shown = { messages: [said('a', 1, { asked: { rex: null } })], keyOf: (id: string) => id };
    const joined = joinTalks(nova.talk, [rex], shown, send);
    expect(joined.watched).toBe(true);
    expect(joined.reply.live.parts).toHaveLength(2);
    expect(joined.workers.map((one) => one.id)).toEqual(['w1']);
    expect(joined.shown).toBe(shown);
    expect([joined.liveAfter, joined.nowAfter, joined.waiting, joined.post]).toEqual([null, null, [], null]);
    expect(joined.actions.send).toBe(send);
    joined.live.stopWorker('w1', false);
    joined.live.stopWorker('w9', false);
    expect(stopped).toEqual(['rex:w1', 'nova:w9']);
  });

  test('an agent that only listens shows no bubble but counts as working', () => {
    const post = { id: 'p', parts: [], done: false, state: null, delivery: 'pending' as const, since: null };
    const rex = talkOf('rex', false, [], { post });
    expect(showsPost(post)).toBe(false);
    expect(joinTalks(rex.talk, [rex], { messages: [], keyOf: (id: string) => id }, send).watched).toBe(false);
    expect(workingAgents(pageOf([], [seat('nova'), seat('rex')]), [rex])).toEqual(['rex']);
  });

  test('a worker belongs to the agent whose message started it, or whose live answer runs it', () => {
    const page = pageOf([reply('r', 2, 'rex', null, [worker('w1')])], [seat('nova'), seat('rex'), seat('zed')]);
    const zed = talkOf('zed', true, [], { workers: [{ id: 'w2', title: 'Dig', task: null, state: 'working', progress: '', at: 1, since: 1, ended: null, tokens: null, under: null, result: null, agent: null }] });
    expect(workerAgent(page, [zed], 'w1/w5')).toBe('rex');
    expect(workerAgent(page, [zed], 'w2')).toBe('zed');
    expect(workerAgent(page, [zed], 'w9')).toBe('nova');
    expect(workerAgent(page, [zed], undefined)).toBe('nova');
  });
});
