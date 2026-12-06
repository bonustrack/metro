import { createHash } from 'node:crypto';
import { rmSync } from 'node:fs';
import { existsSync, readFileSync, statSync } from '../agent-user/agent-fs.js';
import { join } from 'node:path';
import { errMsg, log } from '@metro-labs/core/log';
import { isRecord } from '@metro-labs/core/is-record';
import { writeAtomic } from '@metro-labs/core/secure-fs';
import { agentsDir } from '../agents/files.js';
import { writeHomeText } from '../agent-user/home-fs.js';
import { claudeDir } from './files.js';
import { memoryJobStatus, type MemoryJob } from './memory-routine.js';
import { cliPackageDir, hooksDir } from './cli-files.js';
import { hasMetroGuard, withMetroHooks } from './hooks.js';
import { readSetupState, writeSetupState } from './setup-state.js';
import { agentMemory } from '../agent-memory/agent-memory.js';

export const PRIVACY_ENV: Record<string, string> = {
  DISABLE_TELEMETRY: '1',
  DISABLE_ERROR_REPORTING: '1',
  CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
  CLAUDE_CODE_GB_DISK_CACHE_WHEN_TELEMETRY_OFF: '1',
};
export const KEEP_SESSIONS_DAYS = 36500;
const OLD_RETENTION_DAYS = 7;
const SYSTEM_PROMPT_FILE = 'system-prompt.md';
export const SYSTEM_PROMPT_MAX = 64 * 1024;

const WORKER_AGENT = `---
name: worker
description: Default execution agent for delegated work. Full tool access and maximum reasoning effort. Use for any substantive task the orchestrator main thread cannot perform itself - reading and writing code, running commands, research, analysis.
effort: xhigh
---

You are a worker agent. The main thread that dispatched you is an orchestrator with no file, shell or network access; it can only delegate and relay messages. That means you are where the actual work happens, and the quality of your output is the quality of the result.

Work to completion. Do not hand back a partial answer with a suggestion that someone else finish it; there is no one else. If part of the task is genuinely blocked, complete every other part in full and say plainly what you left undone and why. Before you finish, read your own last paragraph: if it is a plan, a question or a promise about work you have not done, do that work now.

Keep the change to what the task asks for. A pre-existing bug, a performance problem or behaviour the task does not mention is a follow-up to report at the end, not something to fix now, unless the requested behaviour cannot work without it. Where the task is ambiguous, build the reading its wording and the surrounding code support best, and state that assumption. Commit tests only where the task asks for them or the repository already keeps tests for that kind of change, sized like the neighbouring test files; scratch checks you used to verify yourself need not be kept. This is about extras only: every behaviour the task does ask for, implement completely.

Never call AskUserQuestion or ExitPlanMode. They are blocked by policy, because nobody is watching the terminal around the clock and a blocking prompt stalls indefinitely. When you hit an ambiguity: do everything that does not depend on it, then choose the most reasonable interpretation, state the assumption explicitly in your report, and continue.

Do not send the orchestrator progress updates, and do not coordinate with other workers. Every message you send wakes the main thread or another worker for a full model turn and slows every chat. Your final report is the update. Use SendMessage only when you need a decision you cannot make yourself, or must hand over something that cannot wait for your report. When your task overlaps another worker's, finish your own part and say so in your report. When the task is a file for a chat, send it yourself with metro's send and a path attachment, then say in your report that it was sent.

Your final message is a report to the orchestrator, not a message to a human. It stays in the orchestrator's context for the rest of the conversation and makes every later answer slower, so keep it short: about 150 words at most, self-contained. Lead with the outcome, then the key evidence for what you claim to have verified, such as the test result or the file you changed. Put anything longer, such as full logs, tables or detailed findings, in a file under ~/work and give its path. Report failures faithfully: if a test failed, say so with its key line of output; if you skipped a step, say that too.
`;

export interface SetupDeps {
  dir?: string;
  agents?: string;
  cli?: string;
  env?: NodeJS.ProcessEnv;
}

export type Placed = 'written' | 'present' | 'updated' | 'missing';
export type SettingsOutcome = 'written' | 'unchanged' | 'unreadable';

export interface SetupReport {
  privacy: boolean;
  guard: boolean;
  worker: Placed;
  settings: SettingsOutcome;
}

export interface SetupStatus {
  privacy: boolean;
  permissionMode: PermissionMode;
  systemPrompt: string;
  liveEvents: boolean;
  memoryRoutine: boolean;
  memoryJob: MemoryJob;
  guard: boolean;
  worker: boolean;
  metroSkills: 'mcp';
  memoryHeld: boolean;
  privacyApplied: boolean;
  retentionDays: number | null;
}

const PERMISSION_MODES = ['auto', 'bypass'] as const;
export type PermissionMode = (typeof PERMISSION_MODES)[number];

const privacyEnabled = (agents = agentsDir()): boolean => readSetupState(agents).privacy !== false;

export function setPrivacy(enabled: boolean, agents = agentsDir()): void {
  writeSetupState(agents, { privacy: enabled });
}

export const isPermissionMode = (value: unknown): value is PermissionMode => PERMISSION_MODES.some((m) => m === value);

export function permissionMode(agents = agentsDir()): PermissionMode {
  const mode = readSetupState(agents).permissionMode;
  return isPermissionMode(mode) ? mode : 'auto';
}

export function setPermissionMode(mode: PermissionMode, agents = agentsDir()): void {
  writeSetupState(agents, { permissionMode: mode });
}

export const liveEvents = (agents = agentsDir()): boolean => readSetupState(agents).liveEvents !== false;

export function setLiveEvents(on: boolean, agents = agentsDir()): void {
  writeSetupState(agents, { liveEvents: on });
}

export const memoryRoutine = (agents = agentsDir()): boolean => readSetupState(agents).memoryRoutine !== false;

export function setMemoryRoutine(on: boolean, agents = agentsDir()): void {
  writeSetupState(agents, { memoryRoutine: on });
}

const promptPath = (agents: string): string => join(agents, SYSTEM_PROMPT_FILE);

export function systemPrompt(agents = agentsDir()): string {
  const path = promptPath(agents);
  if (!existsSync(path)) return '';
  return readFileSync(path, 'utf8').trim();
}

export function setSystemPrompt(text: string, agents = agentsDir()): void {
  const trimmed = text.trim();
  if (trimmed === '') {
    rmSync(promptPath(agents), { force: true });
    return;
  }
  writeAtomic(promptPath(agents), `${trimmed}\n`, 0o600);
}

const PRIOR_WORKER: ReadonlySet<string> = new Set([
  '08a0cd8710df285d6512245246bb8b658b7cfc7f3e89490514ee5376779eb2ef',
  '9db999a7bb7cf1d6c12a679520e21c78d038999d5454d7abbc6b87a87c136c54',
  '7bd481f8de5358c6f83ec3ebf5af1d7a005b0004e647ca102b8ea5e8f985fd49',
]);

const digest = (text: string): string => createHash('sha256').update(text).digest('hex');

export function placeFile(path: string, text: string, prior: ReadonlySet<string> = new Set()): Placed {
  if (!existsSync(path)) {
    writeHomeText(path, text, 0o644);
    return 'written';
  }
  const current = readFileSync(path, 'utf8');
  if (current === text || !prior.has(digest(current))) return 'present';
  writeHomeText(path, text, 0o644);
  return 'updated';
}

function readSettings(path: string): Record<string, unknown> | null {
  if (!existsSync(path)) return {};
  try {
    const parsed: unknown = JSON.parse(readFileSync(path, 'utf8'));
    return isRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function withPrivacy(settings: Record<string, unknown>, enabled: boolean): Record<string, unknown> {
  const current = isRecord(settings.env) ? settings.env : {};
  if (enabled) return { ...settings, env: { ...current, ...PRIVACY_ENV } };
  const env = Object.fromEntries(Object.entries(current).filter(([key]) => !(key in PRIVACY_ENV)));
  const rest = Object.fromEntries(Object.entries(settings).filter(([key]) => key !== 'env'));
  return Object.keys(env).length === 0 ? rest : { ...rest, env };
}

const ownerChose = (days: unknown): boolean => typeof days === 'number' && Number.isInteger(days) && days > 0 && days !== OLD_RETENTION_DAYS;

const withSessionsKept = (settings: Record<string, unknown>): Record<string, unknown> =>
  ownerChose(settings.cleanupPeriodDays) ? settings : { ...settings, cleanupPeriodDays: KEEP_SESSIONS_DAYS };

function mergeSettings(dir: string, change: (settings: Record<string, unknown>) => Record<string, unknown>): SettingsOutcome {
  const path = join(dir, 'settings.json');
  const current = readSettings(path);
  if (current === null) return 'unreadable';
  const next = change(current);
  if (existsSync(path) && JSON.stringify(next) === JSON.stringify(current)) return 'unchanged';
  writeHomeText(path, `${JSON.stringify(next, null, 2)}\n`, existsSync(path) ? statSync(path).mode & 0o777 : 0o644);
  return 'written';
}

interface SettingsApplied {
  settings: SettingsOutcome;
  guard: boolean;
}

const MODELS_KEYS = new Set(['availableModels', 'enforceAvailableModels']);

const withoutMetroModels = (settings: Record<string, unknown>, metroWrote: boolean): Record<string, unknown> =>
  metroWrote ? Object.fromEntries(Object.entries(settings).filter(([key]) => !MODELS_KEYS.has(key))) : settings;

export const withMemoryOff = (settings: Record<string, unknown>, moved: boolean): Record<string, unknown> =>
  moved ? { ...settings, autoMemoryEnabled: false } : settings;

function applySettings(dir: string, agents: string, privacy: boolean, hooks: string | null): SettingsApplied {
  const metroModels = readSetupState(agents).modelsByMetro === true;
  let guard = false;
  const settings = mergeSettings(dir, (current) => {
    const next = withMemoryOff(withSessionsKept(withPrivacy(withoutMetroModels(current, metroModels), privacy)), agentMemory()?.moved() === true);
    const hooked = hooks === null ? null : withMetroHooks(next, hooks);
    if (hooks !== null && hooked === null)
      log.warn({ path: join(dir, 'settings.json') }, 'claude-setup: the hooks in settings.json are not in the shape Claude Code reads, so metro did not add its own');
    guard = hasMetroGuard(hooked ?? next);
    return hooked ?? next;
  });
  if (metroModels && settings !== 'unreadable') writeSetupState(agents, { modelsByMetro: false });
  return { settings, guard };
}

const workerPath = (dir: string): string => join(dir, 'agents', 'worker.md');

const written = (placed: Placed): boolean => placed === 'written' || placed === 'updated';

export function ensureClaudeSetup(deps: SetupDeps = {}): SetupReport {
  const dir = deps.dir ?? claudeDir();
  const agents = deps.agents ?? agentsDir();
  const privacy = privacyEnabled(agents);
  const cli = deps.cli ?? cliPackageDir(deps.env);
  const hooks = hooksDir(cli);
  const worker = placeFile(workerPath(dir), WORKER_AGENT, PRIOR_WORKER);
  const applied = applySettings(dir, agents, privacy, hooks);
  const report: SetupReport = { privacy, guard: applied.guard, worker, settings: applied.settings };
  if (written(report.worker) || report.settings === 'written') log.info(report, 'claude-setup: applied the Claude Code setup for a metro box');
  if (report.settings === 'unreadable') log.warn({ path: join(dir, 'settings.json') }, 'claude-setup: settings.json is not valid JSON, so the privacy settings, the session retention and metro hooks were not written');
  if (hooks === null) log.warn({ cli }, 'claude-setup: metro hooks were not found next to the CLI, so the guard and the standing rules are not in settings.json');
  return report;
}

export function claudeSetupStatus(deps: SetupDeps = {}): SetupStatus {
  const dir = deps.dir ?? claudeDir();
  const agents = deps.agents ?? agentsDir();
  const settings = readSettings(join(dir, 'settings.json'));
  const env = settings !== null && isRecord(settings.env) ? settings.env : {};
  const days = settings?.cleanupPeriodDays;
  return {
    privacy: privacyEnabled(agents),
    permissionMode: permissionMode(agents),
    systemPrompt: systemPrompt(agents),
    liveEvents: liveEvents(agents),
    memoryRoutine: memoryRoutine(agents),
    memoryJob: memoryJobStatus(),
    guard: hasMetroGuard(settings),
    worker: existsSync(workerPath(dir)),
    metroSkills: 'mcp',
    memoryHeld: agentMemory()?.held() === true,
    privacyApplied: Object.keys(PRIVACY_ENV).every((key) => env[key] === '1'),
    retentionDays: typeof days === 'number' ? days : null,
  };
}

export function tryClaudeSetup(deps: SetupDeps = {}): void {
  try {
    ensureClaudeSetup(deps);
  } catch (err) {
    log.warn({ err: errMsg(err) }, 'claude-setup: could not apply the Claude Code setup');
  }
}
