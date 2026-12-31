import { describe, expect, test } from 'bun:test';
import { toModelSettings } from '@metro-labs/client/api/model';
import { settledSetup, setupOf, type Setup, type SetupInput } from '../src/lib/setup-steps.ts';

const routed = toModelSettings({ route: 'c1', model: '', ready: true, reason: null, source: 'organization', connections: [{ id: 'c1', provider: 'anthropic', label: 'Claude subscription', subscription: true }] });
const none = toModelSettings({ route: '', model: '', ready: false, reason: 'Choose a model first.', connections: [] });
const oldDaemon = toModelSettings({ route: 'c1', model: '', connections: [{ id: 'c1', provider: 'codex', label: '' }] });

const input = (over: Partial<SetupInput>): SetupInput => ({ name: 'Chen', project: 'chen', serverId: 'agntChen001', model: routed, conversations: 0, ...over });

const ids = (setup: ReturnType<typeof setupOf>): string[] => setup.steps.map((step) => `${step.id}:${step.done ? 'done' : 'open'}`);

const settledIds = (setup: Setup | undefined): string[] | undefined => (setup === undefined ? undefined : ids(setup));

const reading = { data: undefined, error: null };
const answered = { data: {}, error: null };
const failed = { data: undefined, error: new Error('The agent did not answer.') };

describe('the setup checklist on Home', () => {
  test('a fresh agent has two steps and the model one is open first', () => {
    const setup = setupOf(input({ model: none }));
    expect(ids(setup)).toEqual(['model:open', 'hello:open']);
    expect(setup.open).toMatchObject({ id: 'model', hint: 'Choose a model first.', target: { kind: 'model', project: 'chen' } });
  });

  test('with a model, Say hello opens a new chat with this agent, with what is done counted', () => {
    const setup = setupOf(input({}));
    expect(ids(setup)).toEqual(['model:done', 'hello:open']);
    expect(setup.done).toBe(1);
    expect(setup.steps[0]?.hint).toBe('Claude subscription');
    expect(setup.open).toMatchObject({ id: 'hello', target: { kind: 'chat-new', agent: 'agntChen001' } });
    expect(setupOf(input({ serverId: null })).open?.target).toEqual({ kind: 'chat-new' });
  });

  test('a conversation says hello, and nothing is left to do', () => {
    const setup = setupOf(input({ conversations: 3 }));
    expect(ids(setup)).toEqual(['model:done', 'hello:done']);
    expect(setup.open).toBeNull();
  });

  test('a step whose facts are unknown is left out, never guessed', () => {
    expect(ids(setupOf(input({ model: undefined, conversations: undefined })))).toEqual([]);
    expect(ids(setupOf(input({ conversations: undefined })))).toEqual(['model:done']);
  });

  test('the checklist waits until every read it is built from has answered, then shows its final steps at once', () => {
    const early = input({ model: undefined, conversations: 0 });
    expect(ids(setupOf(early))).toEqual(['hello:open']);
    expect(settledSetup(early, [reading, answered])).toBeUndefined();
    expect(settledSetup(input({ model: none, conversations: undefined }), [answered, reading])).toBeUndefined();
    const final = settledSetup(input({ model: none }), [answered, answered]);
    expect(settledIds(final)).toEqual(['model:open', 'hello:open']);
    expect(final?.open?.id).toBe('model');
  });

  test('a read that failed leaves its step out and never holds the checklist', () => {
    expect(settledIds(settledSetup(input({ model: undefined, conversations: undefined }), [failed, failed]))).toEqual([]);
    expect(settledIds(settledSetup(input({ conversations: undefined }), [answered, failed]))).toEqual(['model:done']);
    expect(settledSetup(input({}), [])).toEqual(setupOf(input({})));
  });

  test('a daemon that sends no ready flag counts a route as a model', () => {
    expect(setupOf(input({ model: oldDaemon, conversations: undefined })).steps[0]).toMatchObject({ done: true, hint: 'Codex (ChatGPT)' });
  });
});
