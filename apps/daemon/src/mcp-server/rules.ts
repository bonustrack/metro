import { isRecord } from '@metro-labs/core/is-record';
import { RULES_METHOD } from '@metro-labs/http/mcp-server-protocol';
import { askServer, type ServerAnswer, type ServerDeps } from './rpc.js';

const RULES_TIMEOUT_MS = 10_000;
const RULES_MAX = 64 * 1024;

export type ServedRules = { ok: true; rules: string } | { ok: false; reason: string };

function reasonOf(answer: ServerAnswer): string {
  if (answer.ok) return 'mcp.metro.box answered no rules';
  if (answer.reason === 'unset') return 'mcp.metro.box is off on this box, or the agent is not linked to its organization yet';
  if (answer.reason === 'refused') return `mcp.metro.box refused: ${answer.message}`;
  return `mcp.metro.box is unavailable: ${answer.detail}`;
}

export async function servedRules(deps: ServerDeps = {}): Promise<ServedRules> {
  const answer = await askServer(RULES_METHOD, {}, RULES_TIMEOUT_MS, deps);
  const rules = answer.ok && isRecord(answer.result) && typeof answer.result.rules === 'string' ? answer.result.rules.trim() : '';
  return rules !== '' && rules.length <= RULES_MAX ? { ok: true, rules } : { ok: false, reason: reasonOf(answer) };
}
