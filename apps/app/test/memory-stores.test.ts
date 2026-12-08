import { describe, expect, test } from 'bun:test';
import type { MemoryNote, MemoryVersion } from '@metro-labs/client/api/agent-memory';
import type { MemoryStore } from '@metro-labs/client/api/memory-stores';
import type { Member } from '@metro-labs/client/api/organization';
import type { Server } from '@metro-labs/client/api/servers';
import { changeLine, newNoteProblem, movePathProblem, versionLine, writerWords } from '../src/lib/agent-memory.ts';
import { agentPlace, placeKey, placeTarget, placeWords, storePlace, storeTarget } from '../src/lib/memory-place.ts';
import {
  accessParts, deleteStoreLines, FULL_LINE, giveChoices, isPending, ownerName, pathLines, storeAgentName, storeChange, storeChoice, storeCounts, storeFormProblem, storeHeaderLine, storeLines, withStoreChoice,
} from '../src/lib/memory-stores.ts';
import { isPhonePane, phoneBackOf, shellSectionOf } from '../src/lib/shell-sections.ts';

const STORE = 'st0re000001';
const EMMA = 'emma0000001';
const NOW = Date.parse('2026-12-07T12:00:00.000Z');
const LESS: Member = { membershipId: 'om_1', userId: 'user_01LESS', email: 'less@example.com', name: 'Less', picture: null, role: 'admin' };

const store = (extra: Partial<MemoryStore> = {}): MemoryStore => ({
  id: STORE, name: 'Team handbook', slug: 'team-handbook', description: 'How we work.', notes: 12, bytes: 2048, createdAt: NOW, createdBy: null, ownAgent: null,
  agents: [{ agent: EMMA, name: 'Emma', kind: 'box', policy: {}, own: false }], ...extra,
});

const server = (id: string, name: string): Server => ({ id, host: `metro-${id}.ts.net`, name, addedAt: '', instanceId: null, launchedAt: null, avatar: null, slug: null });

describe('what an agent may do with a collection', () => {
  test('everything is allowed by default, Delete follows Write until it has its own rule, and Block is deny', () => {
    expect(accessParts({})).toEqual([{ label: 'Read', choice: 'allow' }, { label: 'Write', choice: 'allow' }, { label: 'Delete', choice: 'allow' }]);
    const ask = withStoreChoice({}, 'write', 'ask');
    expect(ask).toEqual({ write: 'ask' });
    expect(storeChoice(ask, 'delete')).toBe('ask');
    const blocked = withStoreChoice(ask, 'delete', 'block');
    expect(blocked).toEqual({ write: 'ask', tools: { delete: 'deny' } });
    expect(storeChoice(withStoreChoice(blocked, 'write', 'allow'), 'delete')).toBe('block');
    expect(withStoreChoice(blocked, 'read', 'block')).toEqual({ read: 'deny', write: 'ask', tools: { delete: 'deny' } });
    expect(storeChoice({ read: 'ask' }, 'read')).toBe('ask');
  });
});

describe('the words of a collection', () => {
  test('a list row names the description, then the notes, the size and how many agents have it', () => {
    expect(storeCounts(store())).toBe('12 notes · 2 KB · 1 agent');
    expect(storeCounts(store({ notes: 1, agents: [] }))).toBe('1 note · 2 KB · no agent');
    expect(storeLines(store())).toEqual({ subtitle: 'How we work.', detail: '12 notes · 2 KB · 1 agent' });
    expect(storeLines(store({ description: '  ' }))).toEqual({ subtitle: '12 notes · 2 KB · 1 agent', detail: undefined });
    expect(storeHeaderLine(store({ description: '' }))).toBe('No description yet.');
    expect(pathLines(store())).toEqual(['Agents that have it find these notes at /memories/collections/team-handbook/']);
  });

  test("an agent's own collection says whose it is and where that agent and the others find it", () => {
    const own = store({ id: EMMA, name: "Emma's memory", slug: 'emma', description: '', ownAgent: EMMA, agents: [{ agent: EMMA, name: 'Emma (old)', kind: 'box', policy: {}, own: true }] });
    expect(ownerName(own, [server(EMMA, 'Emma')])).toBe('Emma');
    expect(ownerName(own, undefined)).toBe('Emma (old)');
    expect(ownerName({ ...own, agents: [] }, [])).toBe('Removed agent');
    expect(ownerName(store(), [server(EMMA, 'Emma')])).toBeNull();
    expect(storeLines(own, 'Emma')).toEqual({ subtitle: "Emma's own memory", detail: '12 notes · 2 KB · 1 agent' });
    expect(storeHeaderLine(own, 'Emma')).toBe("Emma's own memory.");
    expect(storeHeaderLine({ description: 'Notes.' }, 'Emma')).toBe('Notes.');
    expect(pathLines(own, 'Emma')).toEqual(['Emma finds these notes at /memories/.', 'Other agents that have it find them at /memories/collections/emma/']);
  });

  test('the form refuses an empty or long name, a long description and an empty path name, and sends only what changed', () => {
    expect(storeFormProblem({ name: ' ', description: '', slug: '' }, false)).toBe('Give it a name.');
    expect(storeFormProblem({ name: 'x'.repeat(65), description: '', slug: '' }, false)).toBe('Use 64 characters at most for the name.');
    expect(storeFormProblem({ name: 'A', description: 'x'.repeat(501), slug: '' }, false)).toBe('Use 500 characters at most for the description.');
    expect(storeFormProblem({ name: 'A', description: '', slug: '' }, false)).toBeNull();
    expect(storeFormProblem({ name: 'A', description: '', slug: ' ' }, true)).toBe('Give it a path name.');
    expect(storeChange(store(), { name: 'Team handbook', description: 'How we work.', slug: 'team-handbook' })).toEqual({});
    expect(storeChange(store(), { name: ' Handbook ', description: '', slug: 'handbook' })).toEqual({ name: 'Handbook', description: '', slug: 'handbook' });
  });

  test('deleting names how many notes go and who loses it', () => {
    expect(deleteStoreLines(store())).toEqual([
      'This deletes “Team handbook” from the organization.',
      'Its 12 notes go with it, with every version, and cannot be brought back.',
      'The agent that has it loses it at once.',
    ]);
    const two = store({ notes: 0, agents: [{ agent: EMMA, name: 'Emma', kind: 'box', policy: {}, own: false }, { agent: 'tony0000001', name: 'Tony', kind: 'remote', policy: {}, own: false }] });
    expect(deleteStoreLines(two).slice(1)).toEqual(['It has no note yet.', 'The 2 agents that have it lose it at once.']);
    expect(deleteStoreLines(store({ agents: [] }))).toHaveLength(2);
    expect(deleteStoreLines(store({ notes: 1 }))[1]).toBe('Its 1 note goes with it, with every version, and cannot be brought back.');
  });

  test('an agent is named from the agent list, else from the store, else as removed', () => {
    const row = { agent: EMMA, name: 'Emma (old)', kind: 'box' as const, policy: {}, own: false };
    expect(storeAgentName(row, [server(EMMA, 'Emma')])).toBe('Emma');
    expect(storeAgentName(row, undefined)).toBe('Emma (old)');
    expect(storeAgentName({ ...row, name: null }, [])).toBe('Removed agent');
  });

  test('only agents without it can be given it, by name, and one with 8 already besides its own is marked full', () => {
    const tony = { agent: 'tony0000001', name: 'Tony', kind: 'box' as const, policy: {}, own: false };
    const others = Array.from({ length: 8 }, (_, at) => store({ id: `st0re00001${String(at)}`, agents: [tony] }));
    const owns = ['zed00000001', 'ann00000001'].map((id) => store({ id, ownAgent: id, agents: [{ ...tony, agent: id, own: true }] }));
    const seven = others.slice(1);
    const choices = giveChoices(store(), [store(), ...others, ...owns], [server('zed00000001', 'Zed'), server(EMMA, 'Emma'), server('tony0000001', 'Tony'), server('ann00000001', 'Ann')]);
    expect(choices.map((choice) => [choice.server.name, choice.full])).toEqual([['Ann', false], ['Tony', true], ['Zed', false]]);
    expect(giveChoices(store(), [store(), ...seven, ...owns], [server('tony0000001', 'Tony')]).map((choice) => choice.full)).toEqual([false]);
    expect(FULL_LINE).toBe('Has 8 collections besides its own, the most an agent can have');
  });

  test('a query is pending only before its first answer', () => {
    expect(isPending({ data: undefined, error: null })).toBe(true);
    expect(isPending({ data: undefined, error: new Error('x') })).toBe(false);
    expect(isPending({ data: null, error: null })).toBe(false);
  });
});

describe('a note in a collection', () => {
  test('lives at its store address and says an agent, never the agent', () => {
    const place = storePlace(STORE, 'Team handbook');
    expect(placeKey(place)).toEqual(['store', STORE]);
    expect(placeTarget(place, 'people/less.md')).toEqual({ kind: 'org-memory-store', id: STORE, file: 'people/less.md' });
    expect(storeTarget(STORE, '')).toEqual({ kind: 'org-memory-store', id: STORE, file: null });
    expect(placeWords(place).leaves).toBe('leaves this collection, for every agent that has it');
    const agent = agentPlace(EMMA, 'emma');
    expect(placeKey(agent)).toEqual([EMMA]);
    expect(placeTarget(agent, 'a.md')).toEqual({ kind: 'memory', project: 'emma', claudeProject: 'notes', file: 'a.md' });
    expect(placeWords(agent).leaves).toBe("leaves the agent's memory");
  });

  test('a change or a version by an agent reads as an agent in a collection', () => {
    const note: MemoryNote = { id: 'note0000001', path: 'a.md', size: 1, revision: 2, updatedAt: NOW - 3_600_000, updatedBy: null, updatedKind: 'agent', deleted: false };
    expect(changeLine(note, [LESS], NOW)).toBe('Changed by the agent, 1 h ago');
    expect(changeLine(note, [LESS], NOW, true)).toBe('Changed by an agent, 1 h ago');
    expect(changeLine({ ...note, updatedKind: 'person', updatedBy: LESS.userId }, [LESS], NOW, true)).toBe('Changed by Less, 1 h ago');
    const version: MemoryVersion = { revision: 2, size: 1024, createdAt: NOW, createdBy: null, kind: 'agent', deleted: false, origin: 'box', thread: 'worker', keyLabel: null, agentName: null };
    expect(writerWords(version, [], true)).toBe('An agent from a worker');
    expect(writerWords({ ...version, origin: null, thread: null }, [], true)).toBe('An agent');
    expect(writerWords({ ...version, origin: 'key', keyLabel: 'Laptop' }, [], true)).toBe('Laptop (access key)');
    expect(versionLine(version, [], NOW)).toMatch(/^The agent from a worker · /);
    const tony = { ...version, agentName: 'Tony' };
    expect(writerWords(tony, [], true)).toBe('Tony from a worker');
    expect(writerWords({ ...tony, thread: 'main' }, [], true)).toBe('Tony');
    expect(writerWords({ ...tony, thread: 'chat' }, [], true)).toBe('Tony in a metro.box chat');
    expect(writerWords({ ...tony, origin: null, thread: null }, [], true)).toBe('Tony');
    expect(writerWords({ ...tony, kind: 'routine', origin: null, thread: null }, [], true)).toBe("Tony's memory routine");
    expect(writerWords({ ...tony, origin: 'key', keyLabel: 'Laptop' }, [], true)).toBe('Laptop (access key)');
    expect(writerWords(tony, [], false)).toBe('The agent from a worker');
  });

  test('a new note needs a note path no live note has, and a move keeps its own check', () => {
    expect(newNoteProblem('people/less.md', [])).toBeNull();
    expect(newNoteProblem(' people/less.md ', ['people/less.md'])).toBe('Another note already has that path.');
    expect(newNoteProblem('people/less', [])).toBe('Use up to 5 folders and a file name ending in .md, like people/less.md.');
    expect(movePathProblem('a.md', 'a.md', [])).toBe('The note is already there.');
  });

  test('its pages belong to Memory and draw their own back link on a phone', () => {
    for (const page of [{ kind: 'org-memory-store', id: STORE, file: null }, { kind: 'org-memory-store', id: STORE, file: 'a.md' }, { kind: 'org-memory-note-new', id: STORE }] as const) {
      expect(shellSectionOf(page)).toBe('memory');
      expect(phoneBackOf(page)).toBeNull();
      expect(isPhonePane(page)).toBe(false);
    }
  });
});
