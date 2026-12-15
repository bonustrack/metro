import { afterAll, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { projectFolder } from '../src/session-store.ts';
import { fileNeeded, needHook, stageChat, stageForRun, stageUrl } from '../src/stage.ts';

const cfg = { mcpUrl: 'http://127.0.0.1:8420/mcp/', key: 'mk_x' };

describe('asking the daemon to fetch a session before it resumes', () => {
  test('posts what to fetch with the agent key to the daemon next to its MCP address', async () => {
    const seen: { url: string; init: RequestInit }[] = [];
    await stageForRun(cfg, { main: true }, (url, init) => {
      seen.push({ url, init });
      return Promise.resolve(new Response('{}', { status: 200 }));
    });
    expect(stageUrl(cfg.mcpUrl)).toBe('http://127.0.0.1:8420/mcp/sessions/stage');
    expect(seen[0]?.url).toBe('http://127.0.0.1:8420/mcp/sessions/stage');
    expect(seen[0]?.init.method).toBe('POST');
    expect(seen[0]?.init.headers).toMatchObject({ authorization: 'Bearer mk_x' });
    expect(seen[0]?.init.body).toBe('{"main":true}');
  });

  test('an older daemon without the route counts as fetched; a failure or no answer is told, never thrown', async () => {
    await expect(stageForRun(cfg, { session: 's1-000000' }, () => Promise.resolve(new Response('', { status: 404 })))).resolves.toBe('ok');
    await expect(stageForRun(cfg, { session: 's1-000000' }, () => Promise.resolve(new Response('', { status: 503 })))).resolves.toBe('failed');
    await expect(stageForRun(cfg, { session: 's1-000000' }, () => Promise.reject(new TypeError('fetch failed')))).resolves.toBe('failed');
  });

  test('a chat with no session to resume asks for nothing', async () => {
    let asked = 0;
    await expect(stageChat(cfg, null, () => { asked += 1; return Promise.resolve(new Response('{}')); })).resolves.toBe('ok');
    expect(asked).toBe(0);
  });
});

describe('a file a tool needs before Metro gave it back', () => {
  const S = 'b1f0c2d4-1111-4222-8333-444455556666';
  const claudeDir = mkdtempSync(join(tmpdir(), 'metro-need-'));
  const cwd = '/home/agent';
  const project = join(claudeDir, 'projects', projectFolder(cwd));
  const places = { ...cfg, claudeDir, cwd };
  const pre = (tool: string, input: unknown, session = S) => ({ hook_event_name: 'PreToolUse', tool_name: tool, tool_input: input, tool_use_id: 't', session_id: session, transcript_path: '', cwd }) as never;
  const signal = new AbortController().signal;

  afterAll(() => {
    rmSync(claudeDir, { recursive: true, force: true });
  });

  test('a message to a worker whose transcript is missing asks for that worker, and a Read of a missing session file asks for that file', () => {
    expect(fileNeeded(places, pre('SendMessage', { to: 'a1b2', message: 'go on' }))).toEqual({ session: S, worker: 'a1b2' });
    expect(fileNeeded(places, pre('Read', { file_path: join(project, S, 'tool-results', 'r1.txt') }))).toEqual({ session: S, path: `${S}/tool-results/r1.txt` });
  });

  test('a running worker, a name, no target, a file already there, the transcript, a path outside the project or another tool asks for nothing', () => {
    mkdirSync(join(project, S, 'tool-results'), { recursive: true });
    mkdirSync(join(project, S, 'subagents'), { recursive: true });
    writeFileSync(join(project, S, 'tool-results', 'here.txt'), 'x');
    writeFileSync(join(project, S, 'subagents', 'agent-running1.jsonl'), '{}');
    expect(fileNeeded(places, pre('SendMessage', { to: 'running1', message: 'go on' }))).toBeNull();
    expect(fileNeeded(places, pre('SendMessage', { to: 'Ada Lovelace', message: 'go on' }))).toBeNull();
    expect(fileNeeded(places, pre('SendMessage', { message: 'go on' }))).toBeNull();
    expect(fileNeeded(places, pre('Read', { file_path: join(project, S, 'tool-results', 'here.txt') }))).toBeNull();
    expect(fileNeeded(places, pre('Read', { file_path: join(project, `${S}.jsonl`) }))).toBeNull();
    expect(fileNeeded(places, pre('Read', { file_path: join(project, '..', 'other', S, 'tool-results', 'r1.txt') }))).toBeNull();
    expect(fileNeeded(places, pre('Read', { file_path: '/etc/passwd' }))).toBeNull();
    expect(fileNeeded(places, pre('Read', { file_path: 'tool-results/r1.txt' }))).toBeNull();
    expect(fileNeeded(places, pre('Bash', { command: 'ls' }))).toBeNull();
  });

  test('the hook waits for the daemon, and a failure only lets the tool run as it would have', async () => {
    const seen: string[] = [];
    const hook = needHook(places, (_url, init) => {
      seen.push(String(init.body));
      return Promise.resolve(new Response('{"ready":true}', { status: 200 }));
    });
    expect(hook.matcher).toBe('SendMessage|Read');
    expect(await hook.hooks[0]?.(pre('SendMessage', { to: 'a1b2', message: 'go on' }), 't', { signal })).toEqual({});
    expect(await hook.hooks[0]?.(pre('Bash', { command: 'ls' }), 't', { signal })).toEqual({});
    expect(seen).toEqual([`{"session":"${S}","worker":"a1b2"}`]);
    const failing = needHook(places, () => Promise.reject(new TypeError('fetch failed')));
    expect(await failing.hooks[0]?.(pre('SendMessage', { to: 'a1b2', message: 'go on' }), 't', { signal })).toEqual({});
  });
});
