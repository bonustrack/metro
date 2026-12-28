import { afterAll, describe, expect, test } from 'bun:test';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { HookCallback } from '@anthropic-ai/claude-agent-sdk';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { computerImages, imagesIn, userContentWith, type TurnFile } from '../src/chat-files.ts';
import { turnContent, requestOf, type ChatRequest } from '../src/chat-request.ts';
import { chatOptions, MACHINE_TOOLS } from '../src/chat-turn.ts';
import { runnerConfig } from '../src/config.ts';
import { PEER_TOOLS_OFF } from '../src/own-workers.ts';
import { projectFolder } from '../src/session-store.ts';
import { shareAnswer } from '../src/share-file.ts';
import { fetchFile, localPathOf, needFor, stageFor } from '../src/stage-file.ts';

const HOME = mkdtempSync(join(tmpdir(), 'metro-runner-home-'));
const SESSION = 'b1f0c2d4-1111-4222-8333-444455556666';
const METRO_CONFIG = { type: 'sdk', name: 'metro', instance: null as never } as const;
const env = { METRO_RUNNER_MCP_URL: 'http://10.0.0.2:8420/mcp', METRO_AGENT_KEY: 'mrk_x', HOME, METRO_RUNNER_COMPUTER: 'base', METRO_AGENT_HOME: '/home/agent' };
const cfg = runnerConfig(env, HOME);
const box = runnerConfig({ ...env, METRO_RUNNER_COMPUTER: '', METRO_AGENT_HOME: '' }, HOME);
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]).toString('base64');
const deny = (): Promise<{ behavior: 'deny'; message: string }> => Promise.resolve({ behavior: 'deny', message: 'no' });

const PINNED_SDK = '0.3.290';
const PINNED_TOOLS = ['Bash', 'CronCreate', 'CronDelete', 'CronList', 'DesignSync', 'Edit', 'EnterWorktree', 'ExitWorktree', 'ListAgents', 'Monitor', 'NotebookEdit', 'PushNotification', 'Read', 'SendMessage', 'Skill', 'Task', 'TaskStop', 'WebFetch', 'WebSearch', 'Write'];
const KEPT = ['CronCreate', 'CronDelete', 'CronList', 'DesignSync', 'PushNotification', 'SendMessage', 'Skill', 'Task', 'TaskStop', 'WebSearch', 'Agent', 'TodoWrite', 'ToolSearch', 'AskUserQuestion', 'TaskOutput'];

afterAll(() => {
  rmSync(HOME, { recursive: true, force: true });
});

describe('a chat process that runs in the runner sandbox', () => {
  test('reads the computer and the agent home from its environment, and a box chat has neither', () => {
    expect([cfg.computer, cfg.agentHome]).toEqual(['base', '/home/agent']);
    expect([box.computer, box.agentHome]).toEqual([null, HOME]);
  });

  test("turns Claude Code's machine tools off and keeps the rest, and tells the model where its machine is", () => {
    const options = chatOptions(cfg, METRO_CONFIG, null, deny, {});
    const onBox = chatOptions(box, METRO_CONFIG, null, deny, {});
    expect(options).not.toHaveProperty('tools');
    expect((options.disallowedTools ?? []).filter((tool) => !(onBox.disallowedTools ?? []).includes(tool))).toEqual([...MACHINE_TOOLS]);
    const prompt = options.systemPrompt;
    expect(typeof prompt === 'object' && prompt.type === 'preset' ? prompt.append : '').toContain("Metro's computer tools");
    for (const tool of MACHINE_TOOLS) expect(onBox.disallowedTools).not.toContain(tool);
    expect(typeof onBox.systemPrompt === 'object' && onBox.systemPrompt.type === 'preset' ? onBox.systemPrompt.append : '').not.toContain("Metro's computer tools");
  });

  test("every tool of the pinned Claude Code is a machine tool, a peer tool or kept, so a new one waits for a decision", () => {
    const pin = (JSON.parse(readFileSync(join(import.meta.dir, '..', 'package.json'), 'utf8')) as { dependencies: Record<string, string> }).dependencies['@anthropic-ai/claude-agent-sdk'];
    expect(pin).toBe(PINNED_SDK);
    expect(PINNED_TOOLS.filter((tool) => !MACHINE_TOOLS.includes(tool) && !PEER_TOOLS_OFF.includes(tool) && !KEPT.includes(tool))).toEqual([]);
  });

  test("reads a turn's images through the computer's read_file and inlines them, and lists the rest", async () => {
    const asked: unknown[] = [];
    const answers: Record<string, CallToolResult> = {
      '/home/agent/chat-files/a.png': { content: [{ type: 'text', text: 'image' }, { type: 'image', data: PNG, mimeType: 'image/png' }] },
      '/home/agent/chat-files/b.png': { content: [{ type: 'text', text: 'no such file' }], isError: true },
      '/home/agent/chat-files/c.png': { content: [{ type: 'image', data: PNG, mimeType: 'image/svg+xml' }] },
    };
    const read = computerImages((name, args) => {
      asked.push([name, args]);
      return Promise.resolve(answers[String(args.path)] ?? { content: [] });
    });
    const files: TurnFile[] = ['a.png', 'b.png', 'c.png', 'd.txt'].map((name) => ({ name, type: name.endsWith('.png') ? 'image/png' : 'text/plain', size: 11, path: `/home/agent/chat-files/${name}` }));
    expect(await userContentWith('hi', files, read)).toEqual([{ type: 'text', text: 'hi' }, { type: 'image', source: { type: 'base64', media_type: 'image/png', data: PNG } }]);
    expect(asked).toEqual(['a.png', 'b.png', 'c.png'].map((name) => ['read_file', { path: `/home/agent/chat-files/${name}` }]));
    const failing = computerImages(() => Promise.reject(new Error('down')));
    expect(await userContentWith('hi', files, failing)).toBe('hi');
    const request = requestOf({ t: 'turn', prompt: 'look', files: [files[0]] }) as ChatRequest;
    const content = await turnContent(request, () => Promise.resolve(null), read);
    expect(Array.isArray(content) ? content.map((part) => part.type) : []).toEqual(['text', 'image']);
    expect(imagesIn(null, () => Promise.reject(new Error('no computer')))).toBeNull();
    expect(imagesIn('base', () => Promise.reject(new Error('no computer')))).not.toBeNull();
  });

  test("shares a file by the agent's path with no check here, since the daemon copies it as the agent", () => {
    const shared: unknown[] = [];
    expect(shareAnswer({ path: 'out/report.pdf' }, (file) => shared.push(file) > 0, '/home/agent', HOME, false)).toEqual({ content: [{ type: 'text', text: 'Shared report.pdf.' }] });
    expect(shared).toEqual([{ path: '/home/agent/out/report.pdf', name: 'report.pdf', type: 'application/pdf' }]);
  });

  test("fetches a resumed chat's transcript from Metro into its own projects folder, once, and a file Metro does not hold is no failure", async () => {
    const asked: { url: string; body: unknown }[] = [];
    const fetcher = (url: string, init: RequestInit): Promise<Response> => {
      asked.push({ url, body: JSON.parse(String(init.body)) });
      return Promise.resolve(new Response('{"type":"user"}\n'));
    };
    const dest = join(cfg.claudeDir, 'projects', projectFolder(cfg.cwd), `${SESSION}.jsonl`);
    expect(localPathOf(cfg, { session: SESSION })).toBe(dest);
    expect(await stageFor(cfg, SESSION, fetcher)).toBe('ok');
    expect(readFileSync(dest, 'utf8')).toBe('{"type":"user"}\n');
    expect(await stageFor(cfg, SESSION, fetcher)).toBe('ok');
    expect(await stageFor(cfg, null, fetcher)).toBe('ok');
    expect(asked).toEqual([{ url: 'http://10.0.0.2:8420/mcp/sessions/stage', body: { session: SESSION, file: true } }]);
    const missing = 'c2f0c2d4-1111-4222-8333-444455556666';
    expect(await fetchFile(cfg, { session: missing }, () => Promise.resolve(new Response('', { status: 404 })))).toBe('ok');
    expect(await fetchFile(cfg, { session: missing }, () => Promise.resolve(new Response('', { status: 503 })))).toBe('failed');
    expect(existsSync(localPathOf(cfg, { session: missing }) ?? '')).toBe(false);
  });

  test("fetches a worker's transcript before SendMessage resumes it, into the runner's own folder", async () => {
    const asked: unknown[] = [];
    const matcher = needFor(cfg, (_url, init) => {
      asked.push(JSON.parse(String(init.body)));
      return Promise.resolve(new Response('{"type":"worker"}\n'));
    });
    const hook = matcher.hooks[0] as HookCallback;
    await hook({ hook_event_name: 'PreToolUse', tool_name: 'SendMessage', tool_input: { to: 'w1' }, tool_use_id: 't', session_id: SESSION, transcript_path: '', cwd: '' } as never, 't', { signal: new AbortController().signal });
    expect(asked).toEqual([{ session: SESSION, worker: 'w1', file: true }]);
    expect(readFileSync(join(cfg.claudeDir, 'projects', projectFolder(cfg.cwd), SESSION, 'subagents', 'agent-w1.jsonl'), 'utf8')).toBe('{"type":"worker"}\n');
  });
});
