import { describe, expect, test } from 'bun:test';
import type { AgentMemory, MemoryNote, MemoryVersion } from '@metro-labs/client/api/agent-memory';
import type { Member } from '@metro-labs/client/api/organization';
import { routeHash, routeSelection } from '@metro-labs/client/route';
import { changeLine, deletedNotes, folderOf, liveFiles, memoryHome, movedTarget, notSetUp, movePathProblem, noteAtPath, usageLine, versionLine, versionTitle } from '../src/lib/agent-memory.ts';
import { folderAt, memoryTree } from '../src/components/memory-tree.ts';

const NOW = Date.parse('2026-12-02T12:00:00.000Z');
const HOUR = 3_600_000;
const LESS: Member = { membershipId: 'om_1', userId: 'user_01LESS', email: 'less@example.com', name: 'Less', picture: null, role: 'admin' };

const note = (path: string, extra: Partial<MemoryNote> = {}): MemoryNote => ({
  id: `${path}-id`.padEnd(11, '0').slice(0, 11), path, size: 10, revision: 1, updatedAt: NOW - HOUR, updatedBy: null, updatedKind: 'agent', deleted: false, ...extra,
});

const memory = (notes: MemoryNote[]): AgentMemory => ({ moved: true, notes, usage: null, notMoved: [] });

describe('which memory the page shows', () => {
  test('nothing until api.metro.box answers, then its notes once Metro set the memory up, else that it is not set up yet', () => {
    expect(memoryHome(undefined, false)).toBe('pending');
    expect(memoryHome(undefined, true)).toBe('failed');
    expect(memoryHome(memory([]), false)).toBe('moved');
    expect(memoryHome({ moved: false, notes: [], usage: null, notMoved: [] }, true)).toBe('missing');
    expect(memoryHome({ moved: false, notes: [], usage: null, notMoved: [], hidden: true }, false)).toBe('hidden');
  });

  test("when Metro has not set the memory up, the box says whether old notes are still on it, and an older or silent box reads as not set up", () => {
    expect(notSetUp(undefined, false)).toBe('pending');
    expect(notSetUp(undefined, true)).toBe('missing');
    expect(notSetUp({ memoryHeld: true }, false)).toBe('held');
    expect(notSetUp({ memoryHeld: false }, false)).toBe('missing');
  });

  test('moved notes keep the memory address, so an old box link opens the same note', () => {
    expect(routeHash(movedTarget('emma', ''))).toMatch(/\/memory$/);
    const hash = routeHash(movedTarget('emma', 'people/less.md'));
    expect(hash).toMatch(/\/memory\/notes\/people\/less\.md$/);
    expect(routeSelection(hash)).toMatchObject({ kind: 'memory', file: 'people/less.md' });
    expect(routeSelection('#/emma/memory/-home-agent/people/less.md')).toMatchObject({ kind: 'memory', file: 'people/less.md' });
  });
});

describe('the folder browser on moved notes', () => {
  test('lists live notes only, MEMORY.md included, and keeps deleted ones apart, newest first', () => {
    const notes = [note('MEMORY.md'), note('people/less.md'), note('old.md', { deleted: true, updatedAt: NOW - 3 * HOUR }), note('people/gone.md', { deleted: true, updatedAt: NOW - HOUR })];
    const tree = memoryTree(liveFiles(notes));
    expect(tree.files.map((file) => file.name)).toEqual(['MEMORY.md']);
    expect(folderAt(tree, 'people')?.files.map((file) => file.name)).toEqual(['people/less.md']);
    expect(deletedNotes(notes).map((row) => row.path)).toEqual(['people/gone.md', 'old.md']);
    expect(noteAtPath(memory(notes), 'old.md')?.deleted).toBe(true);
    expect(noteAtPath(memory(notes), 'missing.md')).toBeNull();
    expect(folderOf('a/b/c.md')).toBe('a/b');
    expect(folderOf('c.md')).toBe('');
  });
});

describe('who changed a note and when', () => {
  test('names the person, the agent, the routine or the move, never a raw id', () => {
    expect(changeLine(note('a.md', { updatedKind: 'person', updatedBy: 'user_01LESS' }), [LESS], NOW)).toBe('Changed by Less, 1 h ago');
    expect(changeLine(note('a.md', { updatedKind: 'person', updatedBy: 'user_01GONE' }), [LESS], NOW)).toBe('Changed by an admin, 1 h ago');
    expect(changeLine(note('a.md'), [], NOW)).toBe('Changed by the agent, 1 h ago');
    expect(changeLine(note('a.md', { updatedKind: 'routine', deleted: true }), [], NOW)).toBe('Deleted by the memory routine, 1 h ago');
    expect(changeLine(note('a.md', { updatedKind: 'import' }), [], NOW)).toBe('Moved from the server, 1 h ago');
    expect(changeLine(note('a.md', { updatedAt: null }), [], NOW)).toBe('Changed by the agent');
  });

  test('a version line and title', () => {
    const version: MemoryVersion = { revision: 3, size: 2048, createdAt: NOW - 2 * HOUR, createdBy: null, kind: 'routine', deleted: false, origin: null, thread: null, keyLabel: null, agentName: null };
    expect(versionTitle(version)).toBe('Version 3');
    expect(versionLine(version, [], NOW)).toBe('The memory routine · 2 h ago · 2 KB');
    expect(versionTitle({ ...version, deleted: true })).toBe('Version 3: deleted');
    expect(versionLine({ ...version, kind: 'person', createdBy: 'user_01LESS', deleted: true }, [LESS], NOW)).toBe('Less · 2 h ago');
  });

  test('a version names who wrote it: the agent and from where, an access key by its label, the routine or the person; older versions keep their words', () => {
    const version: MemoryVersion = { revision: 2, size: 10, createdAt: null, createdBy: null, kind: 'agent', deleted: true, origin: 'box', thread: 'main', keyLabel: null, agentName: null };
    const words = (extra: Partial<MemoryVersion>): string => versionLine({ ...version, ...extra }, [LESS], NOW);
    expect(words({})).toBe('The agent');
    expect(words({ thread: 'worker' })).toBe('The agent from a worker');
    expect(words({ thread: 'chat' })).toBe('A metro.box chat');
    expect(words({ origin: 'key', thread: 'worker', keyLabel: 'laptop' })).toBe('laptop (access key)');
    expect(words({ origin: 'key', keyLabel: null })).toBe('An access key');
    expect(words({ kind: 'routine', thread: 'main' })).toBe('The memory routine');
    expect(words({ kind: 'person', origin: null, thread: null, createdBy: 'user_01LESS' })).toBe('Less');
    expect(words({ origin: null, thread: null })).toBe('The agent');
    expect(words({ thread: null })).toBe('The agent');
    expect(words({ kind: 'import', thread: null })).toBe('The move from the server');
  });

  test('the usage line', () => {
    expect(usageLine({ notes: 1, notesLimit: 5000, bytes: 1536, bytesLimit: 25_165_824, history: 0, historyLimit: 25_165_824 })).toBe('1 note · 1.5 KB of 24 MB used');
  });
});

describe('moving a note', () => {
  test('needs a new path that follows the box rules and no live note holds', () => {
    expect(movePathProblem('people/less.md', 'people/less.md', [])).toBe('The note is already there.');
    expect(movePathProblem('../less.md', 'a.md', [])).toContain('ending in .md');
    expect(movePathProblem('less.txt', 'a.md', [])).toContain('ending in .md');
    expect(movePathProblem('b.md', 'a.md', ['b.md'])).toBe('Another note already has that path.');
    expect(movePathProblem(' archive/a.md ', 'a.md', ['b.md'])).toBeNull();
  });
});
