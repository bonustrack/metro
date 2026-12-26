import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { errMsg, log } from '@metro-labs/core/log';
import { RUNNER_PORT, type RunnerRuntime, type RunnerSetup } from '@metro-labs/core/runner-link';
import { projectFolder } from './session-store.js';
import { writeAgentFile } from './runner-agent-file.js';
import { sweepPrivateHomes } from './private-home.js';
import { setupEnv, startRunnerService } from './runner-service.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const CHAT_ENTRY = join(HERE, 'chat-main.ts');
const ENTRIES: Readonly<Record<RunnerRuntime, string>> = { codex: join(HERE, 'codex-main.ts'), agy: join(HERE, 'agy-main.ts') };

const entryOf = (setup: RunnerSetup): string => (setup.runtime === undefined ? CHAT_ENTRY : ENTRIES[setup.runtime.name]);

function signalGroup(child: ChildProcessWithoutNullStreams, signal: NodeJS.Signals): void {
  try {
    if (child.pid !== undefined) process.kill(-child.pid, signal);
  } catch (err) {
    log.debug({ err: errMsg(err), signal }, 'runner: the chat process was already gone');
  }
}

function given(name: string): string {
  const value = process.env[name]?.trim() ?? '';
  if (value === '') throw new Error(`${name} is not set; start the runner with metro runner`);
  return value;
}

const home = process.env.HOME ?? homedir();

function startChat(setup: RunnerSetup): ChildProcessWithoutNullStreams {
  const file = setup.runtime === undefined ? writeAgentFile(setup.agents) : null;
  try {
    const child = spawn(process.execPath, [entryOf(setup)], { cwd: home, env: setupEnv(process.env, setup, file?.path ?? null), stdio: ['pipe', 'pipe', 'pipe'], detached: true });
    for (const event of ['exit', 'error'] as const) child.once(event, () => { file?.remove(); });
    return child;
  } catch (err) {
    file?.remove();
    throw err;
  }
}
const claudeDir = process.env.CLAUDE_CONFIG_DIR ?? join(home, '.claude');
sweepPrivateHomes();
const service = startRunnerService({
  port: Number(process.env.METRO_RUNNER_PORT) || RUNNER_PORT,
  hostname: process.env.METRO_RUNNER_HOST ?? '0.0.0.0',
  key: given('METRO_AGENT_KEY'),
  start: startChat,
  signal: signalGroup,
  transcripts: join(claudeDir, 'projects', projectFolder(home)),
});
log.info({ port: service.port }, 'runner: listening for chat processes from Metro');
for (const name of ['SIGTERM', 'SIGINT'] as const) {
  process.on(name, () => {
    service.stop().then(() => process.exit(0), (err: unknown) => {
      log.warn({ err: errMsg(err) }, 'runner: the service did not stop cleanly');
      process.exit(1);
    });
  });
}
