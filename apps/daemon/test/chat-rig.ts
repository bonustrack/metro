import type { ChildProcessWithoutNullStreams } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { sessionRuntimeOf, type RuntimeSessions, type SessionLeft, type SessionRuntime } from '@metro-labs/core/session-paths';
import { chatStartOf, type ChatSessionMap, type ChatStart } from '../src/chat/sessions.ts';
import type { SavedPost, SavedReply } from '../src/chat/delivery.ts';
import type { Turn } from '../src/chat/turn.ts';
import { ChatTurns, type ChatPids, type ChatRunnerDeps, type ChatSignal } from '../src/chat/turns.ts';

export class FakeChild extends EventEmitter {
  readonly stdin = new PassThrough();
  readonly stdout = new PassThrough();
  readonly stderr = new PassThrough();
  readonly sent: Record<string, unknown>[] = [];
  pid: number | undefined = 4242;

  constructor() {
    super();
    this.stdin.on('data', (chunk: Buffer) => {
      for (const line of chunk.toString().split('\n').filter(Boolean)) this.sent.push(JSON.parse(line) as Record<string, unknown>);
    });
  }

  say(value: unknown): void {
    this.stdout.write(`${JSON.stringify(value)}\n`);
  }

  kill(): boolean {
    return true;
  }

  exit(code: number | null): void {
    setTimeout(() => {
      this.stdout.end();
      this.emit('exit', code);
    }, 5);
  }
}

export class KeptSessions implements ChatSessionMap {
  readonly kept = new Map<string, string>();
  readonly entries = new Map<string, RuntimeSessions>();
  readonly left = new Map<string, SessionLeft>();

  load(): Promise<void> {
    return Promise.resolve();
  }

  begin(chat: string, runtime: SessionRuntime, before: string): ChatStart {
    const current = this.kept.get(chat) ?? null;
    if (current !== null && sessionRuntimeOf(current) !== runtime) this.left.set(chat, { session: current, before });
    return chatStartOf(current, this.entries.get(chat) ?? {}, runtime);
  }

  keep(chat: string, session: string): void {
    this.kept.set(chat, session);
  }
}

export const tick = (ms = 20): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

export async function until(check: () => boolean, ms = 5000): Promise<void> {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error('The chat rig waited too long.');
    await tick(10);
  }
}

export interface Rig {
  turns: ChatTurns;
  children: FakeChild[];
  posted: SavedReply[];
  followed: SavedPost[];
  signals: { signal: ChatSignal; pids: ChatPids | null }[];
  dir: string;
  fail: { posts: number; followUps: number; refused: boolean; gone: boolean };
  clock: { at: number };
  sessions: KeptSessions;
}

export function rig(over: Partial<ChatRunnerDeps> = {}): Rig {
  const dir = mkdtempSync(join(tmpdir(), 'metro-chat-'));
  const children: FakeChild[] = [];
  const posted: Rig['posted'] = [];
  const followed: Rig['followed'] = [];
  const signals: Rig['signals'] = [];
  const fail = { posts: 0, followUps: 0, refused: false, gone: false };
  const clock = { at: Date.now() };
  const sessions = new KeptSessions();
  const turns = new ChatTurns({
    spawn: () => {
      const child = new FakeChild();
      children.push(child);
      return child as unknown as ChildProcessWithoutNullStreams;
    },
    signal: (_child, pids, signal) => {
      signals.push({ signal, pids });
    },
    sessions,
    post: (saved) => {
      if (fail.posts > 0) {
        fail.posts -= 1;
        return Promise.reject(new Error('metro.box is down'));
      }
      posted.push(saved);
      return Promise.resolve();
    },
    followUp: (saved) => {
      if (fail.followUps > 0) {
        fail.followUps -= 1;
        return Promise.reject(new Error('metro.box is down'));
      }
      followed.push(saved);
      return Promise.resolve();
    },
    refused: () => fail.refused,
    gone: () => fail.gone,
    now: () => clock.at,
    pause: (ms) => {
      clock.at += ms;
      return Promise.resolve();
    },
    graceMs: 30,
    ...over,
  });
  return { turns, children, posted, followed, signals, dir, fail, clock, sessions };
}

export const ALICE = { name: 'Alice', email: 'alice@example.com' };
export const ALICE_ID = 'user_01ALICE';

export function startTurn(made: Rig, n: number, chat = 'chat0000001'): Turn {
  const id = `msg0000000${String(n)}`;
  made.turns.start({ id, chat, author: ALICE_ID, prompt: `prompt ${String(n)}`, from: ALICE });
  const turn = made.turns.find(id);
  if (turn === undefined) throw new Error('the turn did not start');
  return turn;
}

export function only(children: FakeChild[], at = 0): FakeChild {
  const child = children[at];
  if (child === undefined) throw new Error('no child');
  return child;
}
