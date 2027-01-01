import { describe, expect, test } from 'bun:test';
import { CHANNEL_SINCE } from '@metro-labs/client/api/chat-channel';
import { toChat, type Chat } from '@metro-labs/client/api/chats';
import { toServer, type ServerStatus } from '@metro-labs/client/api/servers';
import { agentChoices } from '../src/lib/agent-choices.ts';
import { draftChange, draftOf, shareMatches, toggledShare } from '../src/lib/chat-share.ts';

const box = (id: string, name: string) => toServer({ id, name, kind: 'box', host: `${id}.test` });
const servers = [box('nova', 'Nova'), box('rex', 'Rex'), toServer({ id: 'keys', name: 'Keys', kind: 'remote' })];
const at = (version: string | null) => (): ServerStatus => ({ state: 'live', version, owner: null });
const chat = (agents: string[]): Chat => toChat({ id: 'c1', createdBy: 'ann', agent: agents[0], agents });
const ids = (list: readonly { id: string }[]): string[] => list.map((one) => one.id);

describe('the agents offered for a chat', () => {
  test('every agent with a server, never one without', () => {
    expect(ids(agentChoices(chat(['nova']), servers, at(CHANNEL_SINCE)))).toEqual(['nova', 'rex']);
    expect(ids(agentChoices(chat(['nova']), servers, () => undefined))).toEqual(['nova', 'rex']);
    expect(ids(agentChoices(chat(['nova']), servers, at(null)))).toEqual(['nova', 'rex']);
  });

  test('nothing when there is no other agent, or when the one of the chat is too old to share a chat', () => {
    expect(agentChoices(chat(['nova']), servers.slice(0, 1), at(CHANNEL_SINCE))).toEqual([]);
    expect(agentChoices(chat(['nova']), servers, at('0.1.0-beta.400'))).toEqual([]);
  });

  test('an agent too old is not offered, and one already in the chat can still leave', () => {
    const old = (host: string): ServerStatus => ({ state: 'live', version: host === 'rex.test' ? '0.1.0-beta.400' : CHANNEL_SINCE, owner: null });
    expect(agentChoices(chat(['nova']), servers, old)).toEqual([]);
    expect(ids(agentChoices(chat(['nova', 'rex']), servers, old))).toEqual(['nova', 'rex']);
  });
});

describe('adding and removing an agent in the members picker', () => {
  const agents = agentChoices(chat(['nova']), servers, at(CHANNEL_SINCE));
  const rows = (on: Chat, typed = ''): string[] => shareMatches(on, { agents, members: [], roles: [] }, draftOf(on), draftOf(on), typed).map((match) => `${match.checked ? '+' : '-'}${match.kind}:${match.id}`);

  test('the agents of the chat come first and are checked', () => {
    expect(rows(chat(['rex']))).toEqual(['+agent:rex', '-agent:nova']);
    expect(rows(chat(['rex']), 'no')).toEqual(['-agent:nova']);
  });

  test('only the new list of agents is sent, and the last agent stays', () => {
    const one = chat(['nova']);
    const both = toggledShare(draftOf(one), { kind: 'agent', id: 'rex' });
    expect(draftChange(one, both)).toEqual({ agents: ['nova', 'rex'] });
    expect(draftChange(one, toggledShare(draftOf(one), { kind: 'agent', id: 'nova' }))).toBeNull();
    expect(draftChange(chat(['nova', 'rex']), toggledShare(both, { kind: 'agent', id: 'nova' }))).toEqual({ agents: ['rex'] });
  });
});
