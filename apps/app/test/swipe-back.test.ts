import { describe, expect, test } from 'bun:test';
import { drawsUnder, swipeLeaves, workerBack, workerLevels, workerUp } from '../src/lib/swipe-back.js';

describe('the swipe back on a chat page', () => {
  test('leaves after a fifth of the width, or after a quick flick', () => {
    expect(swipeLeaves(81, 0, 400)).toBe(true);
    expect(swipeLeaves(80, 0, 400)).toBe(false);
    expect(swipeLeaves(30, 451, 400)).toBe(true);
    expect(swipeLeaves(30, 450, 400)).toBe(false);
  });

  test('never leaves for a move to the left or one too short to be meant', () => {
    expect(swipeLeaves(-200, -900, 400)).toBe(false);
    expect(swipeLeaves(10, 2000, 400)).toBe(false);
    expect(swipeLeaves(0, 0, 0)).toBe(false);
  });
});

describe('the page under a page that goes back with a swipe', () => {
  test('is drawn for a settings page and for a page one level down', () => {
    expect(drawsUnder({ kind: 'org-skills' }, { kind: 'menu' })).toBe(true);
    expect(drawsUnder({ kind: 'org-skill', id: 'skill000001' }, { kind: 'org-skills' })).toBe(true);
    expect(drawsUnder({ kind: 'home', project: 'agent000001' }, { kind: 'servers' })).toBe(true);
  });

  test('is the kept chats list for a page of the chats, never a second one', () => {
    expect(drawsUnder({ kind: 'org-scheduled' }, { kind: 'chat-home' })).toBe(false);
  });

  test('is an agent page only under a page of the same agent', () => {
    expect(drawsUnder({ kind: 'activity', agent: 'agent000001' }, { kind: 'home', project: 'agent000001' })).toBe(false);
    expect(drawsUnder({ kind: 'home', project: 'agent000002' }, { kind: 'home', project: 'agent000001' })).toBe(false);
  });
});

describe('the swipe back on a worker page', () => {
  test('goes to the chat from a worker, and to the worker above from a worker of a worker', () => {
    expect(workerBack('chat0000001', 'a1')).toEqual({ kind: 'chat', id: 'chat0000001' });
    expect(workerBack('chat0000001', 'a1/b2')).toEqual({ kind: 'chat', id: 'chat0000001', worker: 'a1' });
    expect(workerBack('chat0000001', 'a1/b2/c3')).toEqual({ kind: 'chat', id: 'chat0000001', worker: 'a1/b2' });
  });

  test('a page that keeps its worker in memory goes up the same way, and to no worker from the first one', () => {
    expect(workerUp('a1')).toBeUndefined();
    expect(workerUp('a1/b2/c3')).toBe('a1/b2');
  });

  test('every page under a worker page is known, from the first worker down to the one shown', () => {
    expect(workerLevels(undefined)).toEqual([]);
    expect(workerLevels('a1')).toEqual(['a1']);
    expect(workerLevels('a1/b2/c3')).toEqual(['a1', 'a1/b2', 'a1/b2/c3']);
  });
});
