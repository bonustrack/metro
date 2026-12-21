import { chatModelOf, isChatEffort, type ChatEffort, type ChatModel } from './chat.js';
import { isRecord } from './is-record.js';
import { runnerAgentsOf, runnerEnvOf, type RunnerAgent } from './runner-agents.js';
import { sessionPath } from './session-paths.js';

export const RUNNER_PORT = 8421;
export const RUNNER_PROXY_PORT = 8422;
export const RUNNER_PATH = '/chat';
export const TRANSCRIPT_CHUNK = 256 * 1024;

const MARK = '{"t":"runner.';
const MODEL_MAX = 200;
const MODELS_MAX = 32;
const PROMPT_MAX = 64 * 1024;
const DATA_MAX = Math.ceil(TRANSCRIPT_CHUNK / 3) * 4;
const TEXT_MAX = 4_000;
const BASE64_RE = /^[A-Za-z0-9+/]*={0,2}$/;

export type RunnerMode = 'auto' | 'bypass';

export const CODEX_RUNTIME = 'codex';
export const AGY_RUNTIME = 'agy';

export type RunnerRuntime = typeof CODEX_RUNTIME | typeof AGY_RUNTIME;

const RUNTIMES: readonly unknown[] = [CODEX_RUNTIME, AGY_RUNTIME];

const isRunnerRuntime = (value: unknown): value is RunnerRuntime => RUNTIMES.includes(value);

export interface RuntimeSetup {
  name: RunnerRuntime;
  pick: ChatModel;
  effort?: ChatEffort;
}

export interface RunnerSetup {
  model: string | null;
  models: string[];
  mode: RunnerMode;
  prompt: string | null;
  runtime?: RuntimeSetup;
  agents?: RunnerAgent[];
  env?: Record<string, string>;
}

export interface TranscriptChunk {
  path: string;
  offset: number;
  data: string;
}

export const runnerLine = (t: string, fields: Record<string, unknown> = {}): string => JSON.stringify({ t: `runner.${t}`, ...fields });

export function runnerMessage(text: string): Record<string, unknown> | null {
  if (!text.startsWith(MARK)) return null;
  try {
    const value: unknown = JSON.parse(text);
    return isRecord(value) ? value : null;
  } catch {
    return null;
  }
}

const shortText = (value: unknown, max: number): string | null => (typeof value === 'string' && value.trim() !== '' && value.length <= max ? value : null);
const offsetOf = (value: unknown): number | null => (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null);

function runtimeSetupOf(raw: unknown): RuntimeSetup | null {
  const pick = isRecord(raw) && isRunnerRuntime(raw.name) ? chatModelOf(raw.pick) : null;
  if (pick === null || !isRecord(raw) || !isRunnerRuntime(raw.name)) return null;
  return { name: raw.name, pick, ...(isChatEffort(raw.effort) ? { effort: raw.effort } : {}) };
}

export function runnerSetupOf(raw: Record<string, unknown>): RunnerSetup | null {
  if (raw.t !== 'runner.setup') return null;
  const models = Array.isArray(raw.models) ? raw.models.flatMap((model) => shortText(model, MODEL_MAX) ?? []).slice(0, MODELS_MAX) : [];
  const runtime = runtimeSetupOf(raw.runtime);
  const agents = runnerAgentsOf(raw.agents);
  const env = runnerEnvOf(raw.env);
  return {
    model: shortText(raw.model, MODEL_MAX), models, mode: raw.mode === 'bypass' ? 'bypass' : 'auto', prompt: shortText(raw.prompt, PROMPT_MAX),
    ...(runtime === null ? {} : { runtime }), ...(agents.length === 0 ? {} : { agents }), ...(Object.keys(env).length === 0 ? {} : { env }),
  };
}

export function transcriptOf(raw: Record<string, unknown>): TranscriptChunk | null {
  const offset = offsetOf(raw.offset);
  if (raw.t !== 'runner.transcript' || sessionPath(raw.path) === null || offset === null || typeof raw.data !== 'string') return null;
  if (raw.data.length === 0 || raw.data.length > DATA_MAX || !BASE64_RE.test(raw.data)) return null;
  return { path: String(raw.path), offset, data: raw.data };
}

export function resendOf(raw: Record<string, unknown>): { path: string; from: number } | null {
  const from = offsetOf(raw.from);
  return raw.t === 'runner.resend' && sessionPath(raw.path) !== null && from !== null ? { path: String(raw.path), from } : null;
}

export const stderrOf = (raw: Record<string, unknown>): string | null => (raw.t === 'runner.stderr' && typeof raw.text === 'string' ? raw.text.slice(0, TEXT_MAX) : null);

export function exitOf(raw: Record<string, unknown>): number | null | undefined {
  if (raw.t !== 'runner.exit') return undefined;
  return typeof raw.code === 'number' && Number.isInteger(raw.code) ? raw.code : null;
}
