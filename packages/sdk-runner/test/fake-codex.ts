import { appendFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';

type Json = Record<string, unknown>;

const home = process.env.CODEX_HOME ?? '.';
const note = (value: Json): void => { appendFileSync(join(home, 'fake.jsonl'), `${JSON.stringify(value)}\n`); };
let held: string[] | null = null;
const out = (value: Json): void => {
  const line = `${JSON.stringify(value)}\n`;
  if (held === null) process.stdout.write(line);
  else held.push(line);
};
const together = (step: () => void): void => {
  const lines: string[] = [];
  held = lines;
  step();
  held = null;
  process.stdout.write(lines.join(''));
};
const notify = (method: string, params: Json): void => { out({ method, params }); };

note({ argv: process.argv.slice(2), env: { ...process.env } });

let turns = 0;
let checks = 0;
let plan = '';
let waiting: { thread: string; turn: string } | null = null;

const textOf = (params: Json): string => ((params.input as Json[] | undefined) ?? []).map((input) => (typeof input.text === 'string' ? input.text : '')).join('\n');

function say(thread: string, turn: string, item: string, words: string[]): void {
  notify('item/started', { threadId: thread, turnId: turn, item: { type: 'agentMessage', id: item, text: '' } });
  for (const delta of words) notify('item/agentMessage/delta', { threadId: thread, turnId: turn, itemId: item, delta });
  notify('item/completed', { threadId: thread, turnId: turn, item: { type: 'agentMessage', id: item, text: words.join('') } });
}

function finish(thread: string, turn: string, status = 'completed', error: Json | null = null): void {
  notify('thread/tokenUsage/updated', { threadId: thread, turnId: turn, tokenUsage: { total: {}, last: { totalTokens: 107, inputTokens: 100, cachedInputTokens: 90, outputTokens: 7, reasoningOutputTokens: 0 }, modelContextWindow: null } });
  notify('turn/completed', { threadId: thread, turn: { id: turn, status, error, items: [] } });
}

function tool(thread: string, turn: string, id: string, name: string): void {
  const item = { type: 'mcpToolCall', id, server: 'metro', tool: name, status: 'inProgress', arguments: { command: 'ls' }, result: null, error: null };
  notify('item/started', { threadId: thread, turnId: turn, item });
  notify('item/completed', { threadId: thread, turnId: turn, item: { ...item, status: 'completed', result: { content: [{ type: 'text', text: 'file.txt' }], structuredContent: null } } });
}

function share(thread: string, turn: string): void {
  const sent = { type: 'mcpToolCall', id: 'call_share', server: 'metro', tool: 'share_file', status: 'inProgress', arguments: { path: '/home/agent/out/../chart.png' }, result: null, error: null };
  notify('item/started', { threadId: thread, turnId: turn, item: sent });
  notify('item/completed', { threadId: thread, turnId: turn, item: { ...sent, status: 'completed', result: { content: [{ type: 'text', text: 'Shared chart.png.' }], structuredContent: null } } });
  const refused = { ...sent, id: 'call_refused', arguments: { path: 'chart.png' } };
  notify('item/started', { threadId: thread, turnId: turn, item: refused });
  notify('item/completed', { threadId: thread, turnId: turn, item: { ...refused, status: 'failed', result: { content: [{ type: 'text', text: 'Give the absolute path of the file, starting with /.' }], structuredContent: null } } });
}

function subagent(thread: string, turn: string): void {
  const spawn = { type: 'collabAgentToolCall', id: 'collab_1', tool: 'spawnAgent', status: 'inProgress', senderThreadId: thread, receiverThreadIds: ['thread-sub-0001'], prompt: 'look around', model: null, reasoningEffort: null, agentsStates: {} };
  notify('item/started', { threadId: thread, turnId: turn, item: spawn });
  notify('item/completed', { threadId: thread, turnId: turn, item: { ...spawn, status: 'completed' } });
  notify('turn/started', { threadId: 'thread-sub-0001', turn: { id: 'turn-sub', status: 'inProgress' } });
  tool('thread-sub-0001', 'turn-sub', 'call_sub', 'read_file');
  say('thread-sub-0001', 'turn-sub', 'msg-sub', ['sub agent text']);
  notify('turn/completed', { threadId: 'thread-sub-0001', turn: { id: 'turn-sub', status: 'completed', error: null } });
}

const GATEWAY_ERROR = 'unexpected status 400 Bad Request: {"type":"error","error":{"type":"invalid_request_error","message":"metro gateway: the ChatGPT plan of this account is used up until 18:00."}}';

function play(thread: string, turn: string, text: string): void {
  notify('turn/started', { threadId: thread, turn: { id: turn, status: 'inProgress' } });
  if (text.includes('Metro: Persistent mode is on')) {
    checks += 1;
    if (plan === 'HOLD' || (plan === 'JOB' && checks === 2)) {
      waiting = { thread, turn };
      return;
    }
    if (plan === 'LOOP' || (plan === 'ONE' && checks === 1)) {
      tool(thread, turn, `call_check_${String(checks)}`, 'bash');
      say(thread, turn, `msg-${turn}`, ['Tested.']);
    } else say(thread, turn, `msg-${turn}`, ['No response', ' requested.']);
    return finish(thread, turn);
  }
  const planned = /PLAN-(\w+)/.exec(text)?.[1];
  if (planned !== undefined) {
    plan = planned;
    checks = 0;
  }
  if (text.includes('DIE')) process.exit(1);
  if (text.includes('SLOW')) {
    say(thread, turn, `msg-${turn}`, ['Working']);
    waiting = { thread, turn };
    return;
  }
  if (text.includes('MUTE')) {
    waiting = { thread, turn };
    return;
  }
  if (text.includes('FAIL')) return finish(thread, turn, 'failed', { message: GATEWAY_ERROR, codexErrorInfo: null });
  if (text.includes('PASS') && !text.includes('Metro: your last turn')) {
    say(thread, turn, `msg-${turn}`, ['[pa', 'ss]']);
    return finish(thread, turn);
  }
  if (text.includes('SILENT') && !text.includes('Metro: your last turn')) return finish(thread, turn);
  if (text.includes('TOOL')) tool(thread, turn, 'call_1', 'bash');
  if (text.includes('SUB')) subagent(thread, turn);
  if (text.includes('SHARE')) share(thread, turn);
  say(thread, turn, `msg-${turn}`, ['Hello', ' there']);
  finish(thread, turn);
}

const HANDLERS: Record<string, (params: Json, id: unknown) => void> = {
  initialize: (_params, id) => { out({ id, result: { userAgent: 'fake' } }); },
  'thread/start': (_params, id) => { out({ id, result: { thread: { id: 'thread-new-0001' } } }); },
  'thread/resume': (params, id) => {
    if (params.threadId === 'thread-gone-0001') out({ id, error: { code: -32600, message: 'no rollout found for thread id thread-gone-0001' } });
    else out({ id, result: { thread: { id: params.threadId } } });
  },
  'turn/start': (params, id) => {
    turns += 1;
    const turn = `turn-${String(turns)}`;
    const thread = String(params.threadId);
    const text = textOf(params);
    if (text.includes('REJECT')) return out({ id, error: { code: -32600, message: 'Start refused' } });
    if (text.includes('LATE')) notify('turn/started', { threadId: thread, turn: { id: 'turn-1' } });
    out({ id, result: { turn: { id: turn, status: 'inProgress' } } });
    if (text.includes('LATE')) {
      say(thread, 'turn-1', 'old', ['Wrong answer']);
      finish(thread, 'turn-1');
    }
    play(thread, turn, text);
  },
  'turn/steer': (params, id) => {
    if (waiting === null || params.expectedTurnId !== waiting.turn) {
      out({ id, error: { code: -32600, message: 'no active turn' } });
      return;
    }
    if (textOf(params).includes('HELD')) {
      const refusal = setInterval(() => {
        if (!existsSync(join(home, 'refuse'))) return;
        clearInterval(refusal);
        out({ id, error: { code: -32600, message: 'no active turn' } });
      }, 10);
      return;
    }
    const { thread, turn } = waiting;
    waiting = null;
    together(() => {
      out({ id, result: { turnId: turn } });
      say(thread, turn, `msg-${turn}-steer`, ['Steered answer']);
      finish(thread, turn);
    });
  },
  'turn/interrupt': (_params, id) => {
    out({ id, result: {} });
    if (waiting === null) return;
    const { thread, turn } = waiting;
    waiting = null;
    notify('turn/completed', { threadId: thread, turn: { id: turn, status: 'interrupted', error: null } });
  },
};

const lines = createInterface({ input: process.stdin, crlfDelay: Infinity });
lines.on('line', (line) => {
  const message = JSON.parse(line) as Json;
  note({ in: message });
  const method = typeof message.method === 'string' ? message.method : '';
  if (message.id !== undefined && method !== '') HANDLERS[method]?.((message.params as Json | undefined) ?? {}, message.id);
});
lines.on('close', () => { process.exit(0); });
