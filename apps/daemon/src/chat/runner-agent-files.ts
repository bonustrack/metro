import { join } from 'node:path';
import { isRecord } from '@metro-labs/core/is-record';
import { errMsg, log } from '@metro-labs/core/log';
import { AGENT_FILE_MAX, agentOfMarkdown, RUNNER_AGENTS_MAX, runnerEnvOf, type RunnerAgent } from '@metro-labs/core/runner-agents';
import { listTree, readRangeAsync } from '../agent-user/agent-fs.js';
import { claudeHome } from '../agent-user/user.js';

const SETTINGS_MAX = 256 * 1024;
const FRESH_MS = 60_000;

export interface AgentFiles {
  agents: RunnerAgent[];
  env: Record<string, string>;
}

const NONE: AgentFiles = { agents: [], env: {} };

async function agentOfFile(path: string, size: number): Promise<RunnerAgent | null> {
  try {
    return agentOfMarkdown((await readRangeAsync(path, 0, size)).toString('utf8'));
  } catch (err) {
    log.warn({ err: errMsg(err) }, 'chat: an agent definition of the box could not be read for the runner');
    return null;
  }
}

async function settingsEnv(path: string): Promise<Record<string, string>> {
  try {
    const settings: unknown = JSON.parse((await readRangeAsync(path, 0, SETTINGS_MAX)).toString('utf8'));
    return runnerEnvOf(isRecord(settings) ? settings.env : null);
  } catch {
    return {};
  }
}

const boxClaudeDir = (): string | null => {
  const home = claudeHome();
  return home === null ? null : join(home, '.claude');
};

export async function readAgentFiles(claudeDir: string | null = boxClaudeDir()): Promise<AgentFiles> {
  if (claudeDir === null) return NONE;
  const dir = join(claudeDir, 'agents');
  const listed = await listTree(dir, 1).catch(() => []);
  const files = listed.filter((file) => file.path.endsWith('.md') && file.size > 0 && file.size <= AGENT_FILE_MAX).sort((a, b) => a.path.localeCompare(b.path)).slice(0, RUNNER_AGENTS_MAX);
  const read = await Promise.all(files.map((file) => agentOfFile(join(dir, file.path), file.size)));
  const byName = new Map(read.flatMap((agent) => (agent === null ? [] : [[agent.name, agent] as const])));
  return { agents: [...byName.values()], env: await settingsEnv(join(claudeDir, 'settings.json')) };
}

export class AgentFilesCache {
  private value: AgentFiles = NONE;
  private readAt = Number.NEGATIVE_INFINITY;
  private reading: Promise<void> | null = null;

  constructor(private readonly read: () => Promise<AgentFiles> = readAgentFiles, private readonly now: () => number = Date.now) {}

  current(): AgentFiles {
    this.start();
    return this.value;
  }

  refresh(): Promise<void> {
    this.start();
    return this.reading ?? Promise.resolve();
  }

  private start(): void {
    if (this.reading !== null || this.now() - this.readAt < FRESH_MS) return;
    this.reading = this.read()
      .then((value) => { this.value = value; })
      .catch((err: unknown) => { log.warn({ err: errMsg(err) }, 'chat: the agent definitions of the box could not be read for the runner, so the last ones stay'); })
      .finally(() => {
        this.readAt = this.now();
        this.reading = null;
      });
  }
}
