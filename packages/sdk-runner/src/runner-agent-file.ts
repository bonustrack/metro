import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { errMsg, log } from '@metro-labs/core/log';
import { runnerAgentsOf, type RunnerAgent } from '@metro-labs/core/runner-agents';

export interface AgentFile {
  path: string;
  remove: () => void;
}

export function writeAgentFile(agents: readonly RunnerAgent[] | undefined, root = tmpdir()): AgentFile | null {
  if (agents === undefined || agents.length === 0) return null;
  const dir = mkdtempSync(join(root, 'metro-agents-'));
  const path = join(dir, 'agents.json');
  writeFileSync(path, JSON.stringify(agents), { mode: 0o600 });
  return { path, remove: () => { rmSync(dir, { recursive: true, force: true }); } };
}

export function readAgentFile(path: string | null): RunnerAgent[] {
  if (path === null) return [];
  try {
    return runnerAgentsOf(JSON.parse(readFileSync(path, 'utf8')));
  } catch (err) {
    log.warn({ err: errMsg(err) }, 'chat: the agent definitions from the box could not be read, so this chat has only the built-in agents');
    return [];
  }
}
