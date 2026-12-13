const STATE_PATH = '/mcp/memory/state';
const ENDPOINT = '/mcp/memory';
const PROBE_MS = 5_000;
const CALL_MS = 120_000;
export const KEY_VAR = 'METRO_MEMORY_KEY';
export const MEMORY_TOOL = 'memory';
export const MEMORY_TOOL_NAME = `mcp__metro__${MEMORY_TOOL}`;
export const SESSIONS_TOOL = 'sessions';
export const SESSIONS_TOOL_NAME = `mcp__metro__${SESSIONS_TOOL}`;

export interface Called {
  ok: boolean;
  text: string;
  structured?: Record<string, unknown>;
}

export type MemoryCall = (tool: string, args: Record<string, unknown>) => Promise<Called>;

const record = (value: unknown): Record<string, unknown> => (typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {});

export async function memorySetUp(base: string, key: string | null): Promise<boolean | null> {
  if (key === null) return null;
  try {
    const res = await fetch(`${base}${STATE_PATH}`, { headers: { authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(PROBE_MS) });
    if (res.status === 404) return false;
    if (!res.ok) return null;
    return record(await res.json()).moved === true;
  } catch {
    return null;
  }
}

async function routineRpc(base: string, key: string, id: number, method: string, params: Record<string, unknown>, timeoutMs: number): Promise<{ ok: boolean; status: number; body: Record<string, unknown> }> {
  const res = await fetch(`${base}${ENDPOINT}`, {
    method: 'POST',
    headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id, method, params }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  return { ok: res.ok, status: res.status, body: record(await res.json()) };
}

export async function memoryListed(base: string, key: string): Promise<boolean> {
  try {
    const { body } = await routineRpc(base, key, 0, 'tools/list', {}, PROBE_MS);
    const tools = record(body.result).tools;
    return Array.isArray(tools) && tools.some((tool) => record(tool).name === MEMORY_TOOL);
  } catch {
    return false;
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
      const { ok, status, body } = await routineRpc(base, key, id, 'tools/call', { name: tool, arguments: args }, CALL_MS);
      const result = record(body.result);
      if (!ok || body.error !== undefined) return { ok: false, text: `Metro answered ${String(status)}` };
      const structured = result.structuredContent;
      return { ok: result.isError !== true, text: textOf(result), ...(typeof structured === 'object' && structured !== null ? { structured: record(structured) } : {}) };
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
    '',
    '--allowedTools',
    MEMORY_TOOL_NAME,
    SESSIONS_TOOL_NAME,
    '--mcp-config',
    routineMcpConfig(base),
    '--strict-mcp-config',
    '--disable-slash-commands',
    '--no-session-persistence',
    ...(appended === null ? [] : ['--append-system-prompt', appended]),
  ];
}

export const routineEnv = (env: NodeJS.ProcessEnv, key: string): NodeJS.ProcessEnv => ({ ...env, METRO_SESSION: 'memory', [KEY_VAR]: key, CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1', ENABLE_TOOL_SEARCH: 'false' });
