import { readFileSync } from 'node:fs';
import { isRecord } from '@metro-labs/core/is-record';
import { errMsg, log } from '@metro-labs/core/log';
import type { RunnerConfig } from './config.js';

const RULES_WAIT_MS = 15_000;
const RULES_MAX = 64 * 1024;
const FRONT_MATTER = /^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/;

type Fetcher = (url: string, init: RequestInit) => Promise<Response>;

interface Asked {
  rules: string;
  from: string;
}

export const rulesUrl = (mcpUrl: string): string => `${mcpUrl.replace(/\/+$/, '')}/rules`;

async function askedRules(cfg: Pick<RunnerConfig, 'mcpUrl' | 'key'>, fetcher: Fetcher): Promise<Asked> {
  const res = await fetcher(rulesUrl(cfg.mcpUrl), { headers: { authorization: `Bearer ${cfg.key}` }, signal: AbortSignal.timeout(RULES_WAIT_MS) });
  if (!res.ok) throw new Error(`Metro answered ${String(res.status)}`);
  const body: unknown = await res.json();
  const rules = isRecord(body) && typeof body.rules === 'string' ? body.rules.trim() : '';
  if (rules === '' || rules.length > RULES_MAX) throw new Error('Metro answered no rules');
  return { rules, from: isRecord(body) && typeof body.from === 'string' ? body.from : 'metro' };
}

function fileRules(file: string | null): string | null {
  if (file === null) return null;
  try {
    const rules = readFileSync(file, 'utf8').replace(FRONT_MATTER, '').trim();
    return rules === '' ? null : rules;
  } catch {
    return null;
  }
}

export async function sessionRules(cfg: Pick<RunnerConfig, 'mcpUrl' | 'key' | 'rulesFile'>, fetcher: Fetcher = fetch): Promise<string | null> {
  try {
    const asked = await askedRules(cfg, fetcher);
    log.info({ from: asked.from }, 'sdk-runner: the session starts with the metro rules');
    return asked.rules;
  } catch (err) {
    const rules = fileRules(cfg.rulesFile);
    const said = rules === null ? 'sdk-runner: Metro gave no rules and the installed package has none, so the session starts without them' : 'sdk-runner: Metro gave no rules, so the session starts with the copy in the installed package';
    log.warn({ err: errMsg(err), file: cfg.rulesFile }, said);
    return rules;
  }
}

export const rulesSection = (rules: string | null): string | null =>
  rules === null ? null : `# Metro's standing rules\nThis machine runs as a metro agent. These are its standing rules, from Metro:\n\n${rules}`;
