import { afterAll, afterEach, describe, expect, test } from 'bun:test';
import { EventEmitter } from 'node:events';
import { rmSync } from 'node:fs';
import { PassThrough } from 'node:stream';
import { ChatProcess, type ChatChild } from '../src/chat/process.ts';
import { setStreamEnded } from '../src/chat/stream-ended.ts';
import { Jobs } from '../src/computer/jobs.ts';
import { ComputerSession } from '../src/computer/session.ts';
import { runComputerTool } from '../src/computer/tools.ts';
import { SIDE_IDLE_MS, SideSessions } from '../src/mcp/side-sessions.ts';
import { freshHome, localHost, textOf } from './computer-host.ts';

const home = freshHome();
const host = localHost(home);
const STREAM = 'stream00001';
const mark = { chat: true, computer: 'base', stream: STREAM } as const;

afterAll(() => { rmSync(home, { recursive: true, force: true }); });
afterEach(() => { setStreamEnded(() => undefined); });

describe('what runs for a chat process ends with it', () => {
  test('closing the session stops a command that runs in it, and one asked after that', async () => {
    const session = new ComputerSession();
    const started = Date.now();
    const running = runComputerTool('bash', { command: 'exec sleep 20' }, session, host);
    setTimeout(() => { session.close(); }, 100);
    expect((await running).isError).toBe(true);
    expect((await runComputerTool('bash', { command: 'exec sleep 20' }, session, host)).isError).toBe(true);
    expect(Date.now() - started).toBeLessThan(5_000);
  });

  test('a cancelled call stops its own command and nothing else', async () => {
    const session = new ComputerSession();
    const cancel = new AbortController();
    const cancelled = runComputerTool('bash', { command: 'exec sleep 20' }, session, host, cancel.signal);
    const other = runComputerTool('bash', { command: 'sleep 0.4; echo kept' }, session, host);
    cancel.abort();
    expect(textOf(await cancelled)).toContain('Ended by signal SIGTERM');
    expect(textOf(await other)).toContain('kept');
  });

  test('the end of the process names its stream, and only the sessions of that stream close', async () => {
    const sides = new SideSessions(() => undefined);
    await sides.start('one', mark);
    await sides.start('two', { ...mark, stream: 'stream00002' });
    const child = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(), pid: 4242, kill: () => true }) as unknown as ChatChild & EventEmitter;
    const ended: string[] = [];
    setStreamEnded((stream) => { ended.push(stream); });
    const proc = new ChatProcess('chat0000001', child, { line: () => undefined, gone: () => undefined, failed: () => undefined, signal: () => undefined }, 10);
    child.stdout.emit('end');
    child.emit('exit', 0);
    expect(ended).toEqual([proc.stream]);
    sides.endStream(STREAM);
    expect([sides.find('one'), sides.find('two') === undefined]).toEqual([undefined, false]);
    await sides.closeAll();
  });

  test('a session with a background command is not closed for being quiet, but one with no process to end it is', async () => {
    let now = 1_000_000;
    const real = Object.getOwnPropertyDescriptor(Jobs.prototype, 'live') ?? {};
    Object.defineProperty(Jobs.prototype, 'live', { configurable: true, get: () => 1 });
    const sides = new SideSessions(() => undefined, () => now);
    await sides.start('waits', mark);
    await sides.start('loose', { computer: 'base' });
    now += SIDE_IDLE_MS + 1;
    expect([sides.find('waits') === undefined, sides.find('loose')]).toEqual([false, undefined]);
    Object.defineProperty(Jobs.prototype, 'live', real);
    now += SIDE_IDLE_MS + 1;
    expect(sides.find('waits')).toBeUndefined();
  });
});
