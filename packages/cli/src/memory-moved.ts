import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const STATE_PATH = '/mcp/memory/state';
const ENDPOINT = '/mcp/memory';
const PROBE_MS = 5_000;
const CALL_MS = 120_000;
export const KEY_VAR = 'METRO_MEMORY_KEY';
export const MEMORY_TOOL_NAMES = ['memory_write', 'memory_edit', 'memory_delete', 'memory_move'].map((tool) => `mcp__metro__${tool}`);

export interface MemoryMode {
  moved: boolean;
  dir: string | null;
}

export interface Called {
  ok: boolean;
  text: string;
}

export type MemoryCall = (tool: string, args: Record<string, unknown>) => Promise<Called>;

const NOT_MOVED: MemoryMode = { moved: false, dir: null };
const record = (value: unknown): Record<string, unknown> => (typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {});

export async function memoryMode(base: string, key: string | null): Promise<MemoryMode | null> {
  if (key === null) return null;
  try {
    const res = await fetch(`${base}${STATE_PATH}`, { headers: { authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(PROBE_MS) });
    if (res.status === 404) return NOT_MOVED;
    if (!res.ok) return null;
    const body = record(await res.json());
    if (body.moved !== true) return NOT_MOVED;
    return typeof body.dir === 'string' && body.dir.startsWith('/') ? { moved: true, dir: body.dir } : null;
  } catch {
    return null;
  }
}

const textOf = (result: Record<string, unknown>): string =>
  (Array.isArray(result.content) ? result.content : []).map((part: unknown) => {
    const text = record(part).text;
    return typeof text === 'string' ? text : '';
  }).join('\n');

export function memoryCaller(base: string, key: string): MemoryCall {
  let id = 0;
  return async (tool, args) => {
    id += 1;
    try {
      const res = await fetch(`${base}${ENDPOINT}`, {
        method: 'POST',
        headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
        body: JSON.stringify({ jsonrpc: '2.0', id, method: 'tools/call', params: { name: tool, arguments: args } }),
        signal: AbortSignal.timeout(CALL_MS),
      });
      const body = record(await res.json());
      const result = record(body.result);
      if (!res.ok || body.error !== undefined) return { ok: false, text: `Metro answered ${String(res.status)}` };
      return { ok: result.isError !== true, text: textOf(result) };
    } catch (err) {
      return { ok: false, text: err instanceof Error ? err.message : String(err) };
    }
  };
}

export const routineMcpConfig = (base: string): string =>
  JSON.stringify({ mcpServers: { metro: { type: 'http', url: `${base}${ENDPOINT}`, headers: { authorization: `Bearer \${${KEY_VAR}}` } } } });

export function routineArgs(prompt: string, base: string, appended: string | null): string[] {
  return [
    '-p',
    prompt,
    '--permission-mode',
    'dontAsk',
    '--tools',
    'Read,Glob,Grep',
    '--allowedTools',
    'Read',
    'Glob',
    'Grep',
    ...MEMORY_TOOL_NAMES,
    '--mcp-config',
    routineMcpConfig(base),
    '--strict-mcp-config',
    '--disable-slash-commands',
    '--no-session-persistence',
    ...(appended === null ? [] : ['--append-system-prompt', appended]),
  ];
}

export const routineEnv = (env: NodeJS.ProcessEnv, key: string): NodeJS.ProcessEnv => ({ ...env, METRO_SESSION: 'memory', [KEY_VAR]: key, CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1', ENABLE_TOOL_SEARCH: 'false' });

const ACTIVE = 'workstreams/active';
const DONE = 'workstreams/completed';

export async function settleThroughMetro(copy: string, finished: readonly string[], call: MemoryCall): Promise<string[]> {
  const moved: string[] = [];
  for (const name of finished) {
    const answer = await call('memory_move', { path: `${ACTIVE}/${name}`, to: `${DONE}/${name}` });
    if (answer.ok) moved.push(name);
  }
  const index = join(copy, 'MEMORY.md');
  if (moved.length === 0 || !existsSync(index)) return moved;
  const text = readFileSync(index, 'utf8');
  for (const name of moved) {
    if (text.includes(`${ACTIVE}/${name}`)) await call('memory_edit', { path: 'MEMORY.md', old: `${ACTIVE}/${name}`, new: `${DONE}/${name}`, all: true });
  }
  return moved;
}
