import type { SentModel } from '@metro-labs/core/chat';
import { AGY_RUNTIME, CODEX_RUNTIME, type RunnerRuntime } from '@metro-labs/core/runner-link';
import type { ChatMessage } from '@metro-labs/client/api/chats';
import type { ConnectionRow, ModelSettings } from '@metro-labs/client/api/model';
import type { KeptModel, ModelChoice } from './chat-choice.js';
import { mainModelOf } from './chat-model.js';
import { chatConnections, usableAccounts } from './chat-model-menu.js';
import type { ListRead } from './model-lists.js';

export interface LatestSent {
  model: SentModel;
  count: number;
}

export function latestSent(messages: readonly ChatMessage[]): LatestSent | null {
  let model: SentModel | null = null;
  let count = 0;
  for (const message of messages) {
    if (message.role !== 'user' || message.aside === true || message.model === null) continue;
    model = message.model;
    count += 1;
  }
  return model === null ? null : { model, count };
}

export type SentPick = { kind: 'pending' } | { kind: 'none' } | { kind: 'pick'; pick: ModelChoice };

const PENDING: SentPick = { kind: 'pending' };
const NONE: SentPick = { kind: 'none' };

function isRoute(sent: SentModel, settings: ModelSettings): boolean {
  const main = mainModelOf(settings);
  if (main === null || main.model !== sent.id) return false;
  if (sent.connection !== undefined) return main.connection?.id === sent.connection;
  return sent.provider === undefined || main.connection?.provider === sent.provider;
}

export function sentCandidates(sent: SentModel, settings: ModelSettings): ConnectionRow[] {
  if (isRoute(sent, settings)) return [];
  const usable = usableAccounts(chatConnections(settings));
  if (sent.connection !== undefined) return usable.filter((c) => c.id === sent.connection);
  return sent.provider === undefined ? usable : usable.filter((c) => c.provider === sent.provider);
}

export interface PickFacts {
  settings: ModelSettings | undefined;
  failed: boolean;
  lists: ReadonlyMap<string, ListRead>;
}

function listed(sent: SentModel, conn: ConnectionRow, list: ListRead): boolean {
  if (list.failed) return conn.id === sent.connection;
  return list.data?.some((option) => option.id === sent.id) === true;
}

export function sentPick(sent: SentModel, facts: PickFacts): SentPick {
  const { settings } = facts;
  if (settings === undefined) return facts.failed ? NONE : PENDING;
  if (isRoute(sent, settings)) return { kind: 'pick', pick: null };
  for (const conn of sentCandidates(sent, settings)) {
    const list = facts.lists.get(conn.id);
    if (list === undefined || (list.data === undefined && !list.failed)) return PENDING;
    if (listed(sent, conn, list)) return { kind: 'pick', pick: { connection: conn.id, model: sent.id } };
  }
  return NONE;
}

export type ComposerPick = { kind: 'pending' } | { kind: 'ready'; pick: ModelChoice };

const ready = (pick: ModelChoice): ComposerPick => ({ kind: 'ready', pick });

export const keptPick = (kept: KeptModel | null): ModelChoice => kept?.pick ?? null;

const keptWins = (kept: KeptModel | null, latest: LatestSent): boolean => kept !== null && kept.seen >= latest.count;

export function composerPick(kept: KeptModel | null, latest: LatestSent | null, resolved: SentPick | null): ComposerPick {
  if (latest === null || resolved === null || keptWins(kept, latest)) return ready(keptPick(kept));
  if (resolved.kind === 'pending') return { kind: 'pending' };
  return ready(resolved.kind === 'pick' ? resolved.pick : keptPick(kept));
}

export type ChatRuntime = 'claude' | RunnerRuntime;

const RUNTIME_WORD: Record<ChatRuntime, string> = { claude: 'Claude Code', [CODEX_RUNTIME]: 'Codex', [AGY_RUNTIME]: 'Antigravity' };

const IN_RUNNER: ReadonlyMap<string, RunnerRuntime> = new Map([['codex', CODEX_RUNTIME], ['gemini', AGY_RUNTIME]]);

export function runtimeOf(provider: string | undefined, runner: boolean | null): ChatRuntime | null {
  if (provider === undefined) return null;
  const own = IN_RUNNER.get(provider);
  if (own === undefined) return 'claude';
  if (runner === null) return null;
  return runner ? own : 'claude';
}

export const connectionProvider = (settings: ModelSettings, id: string | undefined): string | undefined => settings.connections.find((c) => c.id === id)?.provider;

export const pickProvider = (pick: ModelChoice, settings: ModelSettings): string | undefined =>
  pick === null ? mainModelOf(settings)?.connection?.provider : connectionProvider(settings, pick.connection);

export function sentProvider(sent: SentModel, settings: ModelSettings, resolved: SentPick | null): string | undefined {
  const named = connectionProvider(settings, sent.connection) ?? sent.provider;
  return named ?? (resolved?.kind === 'pick' ? pickProvider(resolved.pick, settings) : undefined);
}

const moves = (from: ChatRuntime | null, to: ChatRuntime | null): to is ChatRuntime => from !== null && to !== null && from !== to;

export const switchWords = (from: ChatRuntime | null, to: ChatRuntime | null): string | null => (moves(from, to) ? `Switches to ${RUNTIME_WORD[to]}` : null);

export function moveLine(agent: string, from: ChatRuntime | null, to: ChatRuntime | null): string | null {
  if (from === null || !moves(from, to)) return null;
  return `Your next message moves ${agent} from ${RUNTIME_WORD[from]} to ${RUNTIME_WORD[to]}. ${agent} keeps this chat's messages.`;
}
