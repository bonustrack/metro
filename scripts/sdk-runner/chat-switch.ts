import { mkdirSync, mkdtempSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { query, type SDKMessage, type SDKUserMessage } from '../../packages/sdk-runner/node_modules/@anthropic-ai/claude-agent-sdk/sdk.mjs';
import { stream, type Block } from './scripted-upstream.ts';

const MODE = process.argv[2] === 'approval' ? 'approval' : 'request';
const PORT = 21000 + Math.floor(Math.random() * 4000);
const BEFORE = 'x-metro-key: standin\nx-metro-model: connAAAAAAA/model-a';
const AFTER = 'x-metro-key: standin\nx-metro-model: connBBBBBBB/model-b';
const WORKER_TASK = 'WORKER-TASK';
const LIMIT_MS = 90_000;

interface Seen {
  who: 'main' | 'worker';
  step: string;
  pick: string;
}

interface Gate {
  open: () => void;
  wait: Promise<void>;
}

function gate(): Gate {
  let open = (): void => undefined;
  const wait = new Promise<void>((resolve) => { open = resolve; });
  return { open, wait };
}

const seen: Seen[] = [];
const parked = gate();
const release = gate();

function workerAnswer(text: string): { step: string; blocks: Block[] } {
  if (text.includes('tool_result')) return { step: 'after its tool', blocks: [{ type: 'text', text: 'worker done' }] };
  return { step: 'first', blocks: [{ type: 'tool_use', name: 'Bash', input: { command: 'touch probe.txt', description: 'One step' } }] };
}

function mainAnswer(last: string): { step: string; blocks: Block[] } {
  if (last.includes('task-notification')) return { step: 'worker notice', blocks: [{ type: 'text', text: 'Worker result relayed.' }] };
  if (last.includes('SECOND')) return { step: 'second message', blocks: [{ type: 'text', text: 'Second answered.' }] };
  if (last.includes('tool_result')) return { step: 'worker launched', blocks: [{ type: 'text', text: 'Started.' }] };
  if (last.includes('DELEGATE')) return { step: 'first message', blocks: [{ type: 'tool_use', name: 'Agent', input: { description: 'check', prompt: `${WORKER_TASK}: run one step`, subagent_type: 'general-purpose', run_in_background: true } }] };
  return { step: 'other', blocks: [{ type: 'text', text: 'ok' }] };
}

function answer(req: IncomingMessage, res: ServerResponse, body: Record<string, unknown>): void {
  const model = typeof body.model === 'string' ? body.model : '?';
  const messages = Array.isArray(body.messages) ? (body.messages as unknown[]) : [];
  const worker = JSON.stringify(messages[0] ?? '').includes(WORKER_TASK);
  const lastAnswer = messages.findLastIndex((m) => typeof m === 'object' && m !== null && (m as { role?: unknown }).role === 'assistant');
  const { step, blocks } = worker ? workerAnswer(JSON.stringify(messages)) : mainAnswer(JSON.stringify(messages.slice(lastAnswer + 1)));
  const raw = req.headers['x-metro-model'];
  seen.push({ who: worker ? 'worker' : 'main', step, pick: typeof raw === 'string' ? raw : '' });
  if (!worker || step !== 'first' || MODE !== 'request') {
    stream(res, model, blocks);
    return;
  }
  parked.open();
  release.wait.then(() => { stream(res, model, blocks); }).catch(() => undefined);
}

function serve(req: IncomingMessage, res: ServerResponse, raw: Buffer): void {
  const path = (req.url ?? '').split('?')[0] ?? '';
  const body = JSON.parse(raw.length === 0 ? '{}' : raw.toString('utf8')) as Record<string, unknown>;
  if (path.endsWith('/count_tokens')) res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ input_tokens: 100 }));
  else if (!path.endsWith('/messages')) res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ data: [], has_more: false }));
  else if (body.stream === true) answer(req, res, body);
  else res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ id: 'msg_quiet', type: 'message', role: 'assistant', model: 'quiet', content: [{ type: 'text', text: 'ok' }], stop_reason: 'end_turn', stop_sequence: null, usage: { input_tokens: 5, output_tokens: 5 } }));
}

const server = createServer((req, res) => {
  const chunks: Buffer[] = [];
  req.on('data', (chunk: Buffer) => chunks.push(chunk));
  req.on('end', () => { serve(req, res, Buffer.concat(chunks)); });
});
await new Promise<void>((resolve) => { server.listen(PORT, '127.0.0.1', resolve); });

const root = mkdtempSync(join(tmpdir(), 'metro-chat-switch-'));
const cwd = join(root, 'work');
mkdirSync(cwd);

const inputs: SDKUserMessage[] = [];
let wake = (): void => undefined;
let ended = false;

async function* input(): AsyncGenerator<SDKUserMessage> {
  while (!ended) {
    const next = inputs.shift();
    if (next === undefined) await new Promise<void>((resolve) => { wake = resolve; });
    else yield next;
  }
}

function say(text: string): void {
  inputs.push({ type: 'user', message: { role: 'user', content: text }, parent_tool_use_id: null } as SDKUserMessage);
  wake();
}

const session = query({
  prompt: input(),
  options: {
    model: 'claude-sonnet-5-5',
    cwd,
    env: { PATH: process.env.PATH, HOME: root, CLAUDE_CONFIG_DIR: join(root, 'claude'), ANTHROPIC_BASE_URL: `http://127.0.0.1:${String(PORT)}`, ANTHROPIC_API_KEY: 'standin', ANTHROPIC_CUSTOM_HEADERS: BEFORE, DISABLE_AUTOUPDATER: '1', CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1', CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS: '1' },
    settingSources: [],
    permissionMode: MODE === 'approval' ? 'default' : 'bypassPermissions',
    allowDangerouslySkipPermissions: MODE !== 'approval',
    canUseTool: async (tool, toolInput) => {
      if (tool !== 'Bash') return { behavior: 'allow', updatedInput: toolInput };
      parked.open();
      await release.wait;
      return { behavior: 'allow', updatedInput: toolInput };
    },
  },
});

const results: string[] = [];
const notices: string[] = [];
let applied = 'not tried';

async function switchAndAsk(): Promise<void> {
  await parked.wait;
  await session.applyFlagSettings({ env: { ANTHROPIC_CUSTOM_HEADERS: AFTER } });
  applied = 'applied';
  say('SECOND');
}

function take(message: SDKMessage): void {
  if (message.type === 'result') results.push(message.subtype);
  if (message.type === 'system' && message.subtype === 'task_notification') notices.push(message.status);
  if (results.length === 2) release.open();
  if (results.length >= 3 && notices.length > 0) ended = true;
  if (ended) wake();
}

const limit = setTimeout(() => {
  process.stdout.write(`${JSON.stringify({ mode: MODE, seen, results, notices, applied, timedOut: true }, null, 2)}\n`);
  process.exit(1);
}, LIMIT_MS);

say('DELEGATE');
const switching = switchAndAsk().catch((err: unknown) => { applied = `failed: ${String(err)}`; });
for await (const message of session) take(message);
await switching;
clearTimeout(limit);
server.close();

const after = seen.findIndex((row) => row.step === 'second message');
const workerLater = seen.filter((row, at) => row.who === 'worker' && at > after);
const checks = {
  'the setting was applied while the worker ran': applied === 'applied',
  'the second message went out with the new pick': seen.some((row) => row.step === 'second message' && row.pick === 'connBBBBBBB/model-b'),
  'the worker went on after the change': workerLater.some((row) => row.step === 'after its tool'),
  'the worker ended as completed': notices.includes('completed'),
  'no turn failed': results.length >= 3 && results.every((subtype) => subtype === 'success'),
};
process.stdout.write(`${JSON.stringify({ mode: MODE, seen, results, notices, applied, checks }, null, 2)}\n`);
process.exit(Object.values(checks).every(Boolean) ? 0 : 1);
