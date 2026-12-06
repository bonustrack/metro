import { isRecord } from '@metro-labs/core/is-record';
import { MEMORY_METHOD, RULES_METHOD } from '@metro-labs/http/mcp-server-protocol';
import { askServer, type ServerAnswer, type ServerDeps } from './rpc.js';

const SERVED_TIMEOUT_MS = 10_000;
const SERVED_MAX = 64 * 1024;

export type ServedRules = { ok: true; rules: string } | { ok: false; reason: string };
export type ServedMemory = { ok: true; section: string } | { ok: false; reason: string };
type Served = { ok: true; text: string } | { ok: false; reason: string };

function reasonOf(answer: ServerAnswer, what: string): string {
  if (answer.ok) return `mcp.metro.box answered no ${what}`;
  if (answer.reason === 'unset') return 'mcp.metro.box is off on this box, or the agent is not linked to its organization yet';
  if (answer.reason === 'refused') return `mcp.metro.box refused: ${answer.message}`;
  return `mcp.metro.box is unavailable: ${answer.detail}`;
}

async function served(method: string, field: string, what: string, deps: ServerDeps): Promise<Served> {
  const answer = await askServer(method, {}, SERVED_TIMEOUT_MS, deps);
  const value = answer.ok && isRecord(answer.result) ? answer.result[field] : undefined;
  const text = typeof value === 'string' ? value.trim() : '';
  return text !== '' && text.length <= SERVED_MAX ? { ok: true, text } : { ok: false, reason: reasonOf(answer, what) };
}

export async function servedRules(deps: ServerDeps = {}): Promise<ServedRules> {
  const answer = await served(RULES_METHOD, 'rules', 'rules', deps);
  return answer.ok ? { ok: true, rules: answer.text } : answer;
}

export async function servedMemory(deps: ServerDeps = {}): Promise<ServedMemory> {
  const answer = await served(MEMORY_METHOD, 'section', 'memory section', deps);
  return answer.ok ? { ok: true, section: answer.text } : answer;
}
