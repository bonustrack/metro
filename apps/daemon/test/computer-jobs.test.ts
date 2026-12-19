import { afterAll, describe, expect, test } from 'bun:test';
import { mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { jobCommand, type ComputerHost } from '../src/computer/host.ts';
import { JOBS_LIVE_MAX } from '../src/computer/jobs.ts';
import { ComputerSession } from '../src/computer/session.ts';
import { runComputerTool } from '../src/computer/tools.ts';
import type { JobEnd } from '@metro-labs/core/chat-job';
import { freshHome, localHost, textOf } from './computer-host.ts';
import { waitFor } from './wait.ts';

const home = freshHome();
const host = localHost(home);
const sessions: ComputerSession[] = [];
const fresh = (): ComputerSession => {
  const session = new ComputerSession();
  sessions.push(session);
  return session;
};
const call = (session: ComputerSession, name: string, args: Record<string, unknown>, on: ComputerHost = host) => runComputerTool(name, args, session, on);
const start = async (session: ComputerSession, command: string, on: ComputerHost = host): Promise<string> => {
  const text = textOf(await call(session, 'bash', { command, run_in_background: true }, on));
  const id = /^Started (job-\d+) /.exec(text)?.[1];
  if (id === undefined) throw new Error(text);
  return id;
};

async function settle(session: ComputerSession, id: string): Promise<{ last: string; output: string; isError: boolean }> {
  let output = '';
  for (let i = 0; i < 100; i += 1) {
    const result = await call(session, 'bash_output', { job_id: id });
    const [head = '', ...rest] = textOf(result).split('\n');
    const body = rest.join('\n');
    if (body !== '(no new output)') output += body;
    if (!head.startsWith(`${id} is running`)) return { last: head, output, isError: result.isError === true };
    await Bun.sleep(100);
  }
  throw new Error(`${id} never ended`);
}

afterAll(() => {
  for (const session of sessions) session.close();
  rmSync(home, { recursive: true, force: true });
});

describe('background jobs', () => {
  test('a job answers its id at once, then bash_output gives new output and how it ended', async () => {
    const session = fresh();
    const started = Date.now();
    const answer = textOf(await call(session, 'bash', { command: 'echo one; sleep 1; echo two', run_in_background: true }));
    expect(Date.now() - started).toBeLessThan(500);
    expect(answer).toStartWith(`Started job-1 in the background as the agent, in ${home}. `);
    const first = textOf(await call(session, 'bash_output', { job_id: 'job-1' }));
    expect(first).toStartWith('job-1 is running (');
    const done = await settle(session, 'job-1');
    expect(done.last).toMatch(/^job-1 ended with exit code 0 after \d+ s\.$/);
    expect(done.isError).toBe(false);
    expect(`${first.split('\n').slice(1).join('\n')}${done.output}`.replace('(no new output)', '')).toBe('one\ntwo\n');
    expect(textOf(await call(session, 'bash_output', { job_id: 'job-1' }))).toMatch(/^job-1 ended with exit code 0 after \d+ s\.\n\(no new output\)$/);
  });

  test('a failing job is an error with its exit code, and a job starts in the session folder', async () => {
    const session = fresh();
    mkdirSync(join(home, 'work'));
    await call(session, 'bash', { command: 'cd work' });
    const id = await start(session, 'pwd; echo bad >&2; exit 4');
    const done = await settle(session, id);
    expect(done.isError).toBe(true);
    expect(done.last).toMatch(new RegExp(`^${id} ended with exit code 4 after`));
    expect(done.output).toBe(`${join(home, 'work')}\nbad\n`);
  });

  test('bash_kill stops a job at once and says it was stopped', async () => {
    const session = fresh();
    const id = await start(session, 'echo begun; exec sleep 30');
    await Bun.sleep(200);
    const started = Date.now();
    const result = await call(session, 'bash_kill', { job_id: id });
    expect(Date.now() - started).toBeLessThan(2000);
    expect(result.isError).toBeUndefined();
    expect(textOf(result)).toMatch(new RegExp(`^${id} was stopped with bash_kill after \\d+ s\\.\\nbegun\\n$`));
  });

  test('each read of a loud job is capped and says what it cut', async () => {
    const session = fresh();
    const id = await start(session, "printf START; head -c 100000 /dev/zero | tr '\\0' a; printf END");
    const done = await settle(session, id);
    expect(done.output).toStartWith('START');
    expect(done.output).toEndWith('END');
    expect(done.output).toContain('[output cut: ');
    expect(done.output.length).toBeLessThan(30_300);
  });

  test(`at most ${String(JOBS_LIVE_MAX)} jobs run at once in a session, and closing the session stops them`, async () => {
    const session = fresh();
    const ids: string[] = [];
    for (let i = 0; i < JOBS_LIVE_MAX; i += 1) ids.push(await start(session, 'exec sleep 30'));
    const refused = await call(session, 'bash', { command: 'true', run_in_background: true });
    expect(refused.isError).toBe(true);
    expect(textOf(refused)).toContain(`${String(JOBS_LIVE_MAX)} background jobs already run in this session`);
    expect(await start(fresh(), 'true')).toBe('job-1');
    session.close();
    for (const id of ids) expect((await settle(session, id)).last).toMatch(new RegExp(`^${id} was stopped with bash_kill`));
    expect(await start(session, 'true')).toBe(`job-${String(JOBS_LIVE_MAX + 1)}`);
  });

  test('a job of another session, an unknown id and bad arguments are errors', async () => {
    const session = fresh();
    await start(session, 'true');
    for (const name of ['bash_output', 'bash_kill']) {
      expect(textOf(await call(fresh(), name, { job_id: 'job-1' }))).toBe(`${name}: there is no background job job-1 in this session`);
      expect((await call(session, name, {})).isError).toBe(true);
    }
    expect(textOf(await call(session, 'bash', { command: 'ls', run_in_background: true, timeout_ms: 5000 }))).toBe('bash: a background job has no timeout_ms; stop it with bash_kill');
    expect((await call(session, 'bash', { command: 'ls', run_in_background: 'yes' })).isError).toBe(true);
  });

  test('a job that cannot start says so when read', async () => {
    const session = fresh();
    const broken: ComputerHost = { ...host, job: () => ['/nonexistent/metro-sudo', []] };
    const id = await start(session, 'ls', broken);
    const done = await settle(session, id);
    expect(done.isError).toBe(true);
    expect(done.last).toStartWith(`${id} could not be started as the agent: `);
  });

  test('as the agent, a job runs through sudo under timeout with no time limit, so bash_kill stops its whole process group', () => {
    const [bin, args] = jobCommand({ name: 'agent', uid: 1001, gid: 1001, home: '/home/agent' }, 'make video', '/home/agent/clips');
    expect(bin).toBe('sudo');
    expect(args.slice(0, 6)).toEqual(['-n', '-u', 'agent', '--', 'env', '-i']);
    expect(args.slice(-9, -3)).toEqual(['/usr/bin/timeout', '-k', '5', '0', '/bin/bash', '-c']);
    expect(args.at(-3)).toEndWith('; set --; make video');
    expect(args.slice(-2)).toEqual(['bash', '/home/agent/clips']);
  });
});

describe('bash_output can wait', () => {
  test('it answers as soon as the job prints something new', async () => {
    const session = fresh();
    const id = await start(session, 'sleep 0.5; echo late; exec sleep 30');
    const started = Date.now();
    const text = textOf(await call(session, 'bash_output', { job_id: id, wait_ms: 20_000 }));
    expect(Date.now() - started).toBeLessThan(5000);
    expect(text).toMatch(new RegExp(`^${id} is running \\(\\d+ s\\)\\.\\nlate\\n$`));
    await call(session, 'bash_kill', { job_id: id });
  });

  test('it answers as soon as the job ends, and at once when output is already waiting', async () => {
    const session = fresh();
    const id = await start(session, 'sleep 0.5');
    const started = Date.now();
    expect(textOf(await call(session, 'bash_output', { job_id: id, wait_ms: 20_000 }))).toMatch(new RegExp(`^${id} ended with exit code 0`));
    expect(Date.now() - started).toBeLessThan(5000);
    const loud = await start(session, 'echo now; exec sleep 30');
    await Bun.sleep(300);
    const again = Date.now();
    expect(textOf(await call(session, 'bash_output', { job_id: loud, wait_ms: 20_000 }))).toEndWith('\nnow\n');
    expect(Date.now() - again).toBeLessThan(1000);
    await call(session, 'bash_kill', { job_id: loud });
  });

  test('it gives up after wait_ms with no new output, and refuses a wait out of range', async () => {
    const session = fresh();
    const id = await start(session, 'exec sleep 30');
    const started = Date.now();
    expect(textOf(await call(session, 'bash_output', { job_id: id, wait_ms: 300 }))).toMatch(new RegExp(`^${id} is running \\(\\d+ s\\)\\.\\n\\(no new output\\)$`));
    expect(Date.now() - started).toBeGreaterThanOrEqual(290);
    for (const wait_ms of [-1, 600_001, 1.5, '10']) expect((await call(session, 'bash_output', { job_id: id, wait_ms })).isError).toBe(true);
    await call(session, 'bash_kill', { job_id: id });
  });
});

describe('the end of a background job reaches its session', () => {
  const told = (): { session: ComputerSession; ends: JobEnd[] } => {
    const ends: JobEnd[] = [];
    const session = new ComputerSession('base', (job) => { ends.push(job); });
    sessions.push(session);
    return { session, ends };
  };

  test('once, with how it ended, when nothing read that it ended', async () => {
    const { session, ends } = told();
    const id = await start(session, 'echo hi; exit 3');
    await waitFor(() => ends.length > 0, 4000);
    await Bun.sleep(1200);
    expect(ends).toHaveLength(1);
    expect(ends[0]).toMatchObject({ id, status: 3, signal: null });
    expect(ends[0]?.ms).toBeGreaterThanOrEqual(0);
  });

  test('not when bash_output already showed the end, nor when bash_kill or the session stopped the job', async () => {
    const read = told();
    const shown = await start(read.session, 'true');
    expect(textOf(await call(read.session, 'bash_output', { job_id: shown, wait_ms: 3000 }))).toMatch(/ended with exit code 0/);
    const killed = told();
    await call(killed.session, 'bash_kill', { job_id: await start(killed.session, 'sleep 30') });
    const closed = told();
    await start(closed.session, 'sleep 30');
    closed.session.close();
    await Bun.sleep(1800);
    expect([...read.ends, ...killed.ends, ...closed.ends]).toEqual([]);
  });
});
