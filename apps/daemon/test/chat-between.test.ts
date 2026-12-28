import { afterEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { deliverBetween } from '../src/chat/between.ts';
import { ALICE, ALICE_ID, only, rig as makeRig, startTurn, until, type FakeChild, type Rig } from './chat-rig.ts';

const CHAT = 'chat0000001';
const SENT = { message: 'msg00000009', target: CHAT, from: { chat: 'chat0000002', title: 'Build' }, sender: ALICE, model: null };
const dirs: string[] = [];

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function fresh(file?: string): Rig & { file: string } {
  const at = file ?? join(mkdtempSync(join(tmpdir(), 'metro-between-')), 'chat-unfinished.json');
  const made = makeRig({ goOnMs: 10, unfinished: at });
  dirs.push(dirname(at), made.dir);
  return { ...made, file: at };
}

const turnOf = (child: FakeChild): Record<string, unknown> | undefined => child.sent.find((line) => line.t === 'turn');
const saidTo = (child: FakeChild): { prompt: string; from?: unknown }[] => {
  const line = turnOf(child) as { prompt: string; from?: unknown; messages?: { prompt: string; from?: unknown }[] };
  return line.messages ?? [line];
};

describe('a message from another chat of the agent', () => {
  test('starts the session of a closed chat, for the same person, as a message of Metro and never of that person', async () => {
    const made = fresh();
    expect(await deliverBetween(made.turns, SENT, ALICE_ID, 'Are the colours final?')).toBe(true);
    await until(() => made.children.length === 1 && turnOf(only(made.children)) !== undefined);
    const [said] = saidTo(only(made.children));
    expect(said?.from).toBeUndefined();
    expect(said?.prompt).toStartWith('Metro: ');
    expect(said?.prompt).toContain('<session-message chat="chat0000002" title="Build">\nAre the colours final?\n</session-message>');
    expect(made.turns.askersOf(CHAT)).toEqual([ALICE_ID]);
  });

  test('waits its turn in a chat that is working', async () => {
    const made = fresh();
    startTurn(made, 1);
    await until(() => turnOf(only(made.children)) !== undefined);
    expect(await deliverBetween(made.turns, SENT, ALICE_ID, 'hi')).toBe(true);
    expect(made.turns.find('msg00000009')).toBeDefined();
    expect(made.children).toHaveLength(1);
  });

  test('is still a message of another chat after a restart', async () => {
    const made = fresh();
    await deliverBetween(made.turns, SENT, ALICE_ID, 'hi');
    const next = fresh(made.file);
    next.turns.restore();
    await until(() => next.children.length > 0 && turnOf(only(next.children)) !== undefined);
    const said = saidTo(only(next.children));
    expect(said.every((one) => one.from === undefined)).toBe(true);
    expect(said.map((one) => one.prompt).join('\n')).toContain('<session-message chat="chat0000002"');
  });

  test('is not handed over when metro.box answers something else', async () => {
    const made = fresh();
    for (const bad of [{}, { ...SENT, message: 'x' }, { ...SENT, from: null }, { ...SENT, sender: { email: 'a' } }]) expect(await deliverBetween(made.turns, bad, ALICE_ID, 'hi')).toBe(false);
    expect(made.children).toHaveLength(0);
  });
});
