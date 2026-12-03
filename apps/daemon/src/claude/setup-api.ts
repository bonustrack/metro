import type { IncomingMessage } from 'node:http';
import { isRecord } from '@metro-labs/core/is-record';
import { ApiError } from '@metro-labs/http/api-error';
import { readJsonBody } from '@metro-labs/http/api-http';
import {
  claudeSetupStatus,
  ensureClaudeSetup,
  isPermissionMode,
  liveEvents,
  permissionMode,
  setLiveEvents,
  setMemoryRoutine,
  setPermissionMode,
  setPrivacy,
  setSystemPrompt,
  systemPrompt,
  SYSTEM_PROMPT_MAX,
  type PermissionMode,
  type SetupDeps,
} from './setup.js';
import { assertSessionStopped, type SessionDeps } from './session.js';
import { tryMemoryJob } from './memory-routine.js';

const SETUP_BODY_MAX = SYSTEM_PROMPT_MAX * 2;

export interface SetupApiDeps {
  session?: SessionDeps;
  setup?: SetupDeps;
  liveEvents?: (on: boolean) => void;
  memoryJob?: (on: boolean) => void;
}

interface SetupChange {
  privacy?: boolean;
  permissionMode?: PermissionMode;
  systemPrompt?: string;
  liveEvents?: boolean;
  memoryRoutine?: boolean;
}

function promptChange(raw: unknown): string | undefined {
  if (raw === undefined) return undefined;
  if (typeof raw !== 'string') throw new ApiError('systemPrompt must be text', 400);
  if (Buffer.byteLength(raw) > SYSTEM_PROMPT_MAX) throw new ApiError(`systemPrompt must be under ${String(SYSTEM_PROMPT_MAX / 1024)} KiB`, 400);
  return raw;
}

function flagChange(raw: unknown, name: string): boolean | undefined {
  if (raw === undefined) return undefined;
  if (typeof raw !== 'boolean') throw new ApiError(`${name} must be true or false`, 400);
  return raw;
}

function modeChange(raw: unknown): PermissionMode | undefined {
  if (raw === undefined) return undefined;
  if (!isPermissionMode(raw)) throw new ApiError('permissionMode must be auto or bypass', 400);
  return raw;
}

function setupChange(body: unknown): SetupChange {
  if (!isRecord(body)) throw new ApiError('a body is required', 400);
  const change: SetupChange = {
    privacy: flagChange(body.privacy, 'privacy'),
    permissionMode: modeChange(body.permissionMode),
    systemPrompt: promptChange(body.systemPrompt),
    liveEvents: flagChange(body.liveEvents, 'liveEvents'),
    memoryRoutine: flagChange(body.memoryRoutine, 'memoryRoutine'),
  };
  const given = Object.fromEntries(Object.entries(change).filter(([, value]) => value !== undefined)) as SetupChange;
  if (Object.keys(given).length === 0) throw new ApiError('nothing to change', 400);
  return given;
}

function changesSession(change: SetupChange, agents: string | undefined): boolean {
  return (change.permissionMode !== undefined && change.permissionMode !== permissionMode(agents))
    || (change.systemPrompt !== undefined && change.systemPrompt.trim() !== systemPrompt(agents));
}

function applyLiveEvents(on: boolean, deps: SetupApiDeps): void {
  const agents = deps.setup?.agents;
  if (on !== liveEvents(agents)) setLiveEvents(on, agents);
  deps.liveEvents?.(on);
}

function applyMemoryRoutine(on: boolean, deps: SetupApiDeps): void {
  setMemoryRoutine(on, deps.setup?.agents);
  (deps.memoryJob ?? tryMemoryJob)(on);
}

async function saveSessionSettings(change: SetupChange, deps: SetupApiDeps): Promise<void> {
  const agents = deps.setup?.agents;
  if (changesSession(change, agents)) await assertSessionStopped({ ...deps.session, agents: deps.session?.agents ?? agents });
  if (change.permissionMode !== undefined) setPermissionMode(change.permissionMode, agents);
  if (change.systemPrompt !== undefined) setSystemPrompt(change.systemPrompt, agents);
}

async function applySetupChange(change: SetupChange, deps: SetupApiDeps): Promise<void> {
  const setup = deps.setup ?? {};
  await saveSessionSettings(change, deps);
  if (change.privacy !== undefined) setPrivacy(change.privacy, setup.agents);
  if (change.liveEvents !== undefined) applyLiveEvents(change.liveEvents, deps);
  if (change.memoryRoutine !== undefined) applyMemoryRoutine(change.memoryRoutine, deps);
  ensureClaudeSetup(setup);
}

export async function setupAnswer(req: IncomingMessage, deps: SetupApiDeps): Promise<unknown> {
  const setup = deps.setup ?? {};
  const method = req.method ?? 'GET';
  if (method === 'GET') return claudeSetupStatus(setup);
  if (method !== 'POST') throw new ApiError('method not allowed', 405);
  const change = setupChange(await readJsonBody(req, SETUP_BODY_MAX));
  await applySetupChange(change, deps);
  return claudeSetupStatus(setup);
}
