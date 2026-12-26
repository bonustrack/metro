import { afterEach, describe, expect, spyOn, test } from 'bun:test';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { log } from '@metro-labs/core/log';
import { ApiError } from '@metro-labs/http/api-error';
import { ALICE, ALICE_ID, only, rig as makeRig, tick, until, type Rig } from './chat-rig.ts';

const CHAT = 'chatPrivat1';
const SAID = 'the secret word is pineapple';
const rigs: Rig[] = [];

const fresh = (...args: Parameters<typeof makeRig>): Rig => {
  const made = makeRig(...args);
  rigs.push(made);
  return made;
};

const send = (made: Rig, id: string, more: { ephemeral?: boolean } = { ephemeral: true }): void => {
  made.turns.start({ id, chat: CHAT, author: ALICE_ID, prompt: SAID, from: ALICE, ...more });
};

function statusOf(step: () => unknown): number | null {
  try {
    step();
    return null;
  } catch (err) {
    if (err instanceof ApiError) return err.status;
    throw err;
  }
}

afterEach(() => {
  for (const made of rigs.splice(0)) rmSync(made.dir, { recursive: true, force: true });
});

describe('a private chat on the box', () => {
  test('keeps nothing: no saved reply, session, unfinished work, title, tags or log line with its chat', async () => {
    const lines: unknown[] = [];
    const spies = (['info', 'warn', 'debug'] as const).map((level) => spyOn(log, level).mockImplementation((...args: unknown[]) => { lines.push(args); }));
    const renamed: string[] = [];
    const removed: string[] = [];
    try {
      const unfinished = join(tmpdir(), `metro-unfinished-${String(process.pid)}.json`);
      const kept = fresh({ unfinished, rename: (chat) => { renamed.push(chat); return Promise.resolve(''); }, removeEphemeral: (chat) => { removed.push(chat); } });
      send(kept, 'msg00000001');
      const child = only(kept.children);
      child.say({ t: 'session', id: '11111111-1111-4111-8111-111111111111' });
      child.say({ t: 'title', title: SAID });
      child.say({ t: 'usage', r: 'msg00000001', model: 'x', total: 1 });
      child.say({ t: 'post', r: 'post0000001' });
      child.say({ t: 'part', r: 'post0000001', n: 0, part: { type: 'text', text: SAID } });
      child.say({ t: 'done', r: 'post0000001', state: 'done', error: null });
      child.say({ t: 'done', r: 'msg00000001', state: 'error', error: 'no' });
      await until(() => kept.turns.find('msg00000001')?.done === true);
      expect(kept.turns.find('post0000001')?.done).toBe(true);
      kept.turns.closeEphemeral(CHAT);
      child.exit(1);
      await until(() => kept.turns.liveCount() === 0);
      expect(kept.posted).toEqual([]);
      expect(kept.followed).toEqual([]);
      expect(kept.sessions.kept.size).toBe(0);
      expect(existsSync(unfinished) ? readFileSync(unfinished, 'utf8') : '').not.toContain(CHAT);
      expect(renamed).toEqual([]);
      expect(removed).toContain(CHAT);
      expect(JSON.stringify(lines)).not.toContain(CHAT);
      expect(JSON.stringify(lines)).not.toContain('pineapple');
    } finally {
      rmSync(join(tmpdir(), `metro-unfinished-${String(process.pid)}.json`), { force: true });
      for (const spy of spies) spy.mockRestore();
    }
  });

  test('stays closed once the person left, and cannot be mixed with a chat that is kept', async () => {
    const made = fresh();
    send(made, 'msg00000001');
    expect(statusOf(() => { send(made, 'msg00000002', {}); })).toBe(403);
    made.turns.closeEphemeral(CHAT);
    expect(made.turns.find('msg00000001')).toBeUndefined();
    expect(statusOf(() => { send(made, 'msg00000003'); })).toBe(410);
    only(made.children).exit(0);
    await until(() => made.turns.liveCount() === 0);
    expect(statusOf(() => { send(made, 'msg00000004'); })).toBe(410);
    const other = fresh();
    send(other, 'msg00000001', {});
    expect(statusOf(() => { send(other, 'msg00000002'); })).toBe(403);
  });

  test('is wiped when nobody watches it, and takes a new message afterwards', async () => {
    const made = fresh({ privateAwayMs: 30 });
    send(made, 'msg00000001');
    await until(() => made.turns.find('msg00000001') === undefined);
    only(made.children).exit(0);
    await until(() => made.turns.liveCount() === 0);
    await tick();
    send(made, 'msg00000002');
    expect(made.children).toHaveLength(2);
  });

  test('is not offered to videos, which Metro keeps', () => {
    const made = fresh();
    send(made, 'msg00000001');
    const { stream } = only(made.children).sent[0] ?? {};
    expect(made.turns.chatOfStream(String(stream))).toBe(CHAT);
    expect(made.turns.videoTurn(String(stream))).toBeNull();
  });
});
