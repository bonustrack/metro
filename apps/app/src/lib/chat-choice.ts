import { chatModelOf, type ChatModel } from '@metro-labs/core/chat';
import { isRecord } from '@metro-labs/core/is-record';
import type { TurnChoice } from '@metro-labs/client/api/chat-turns';
import type { ServerStatus } from '@metro-labs/client/api/servers';
import { olderThan } from '@metro-labs/client/api/version';
import { readItem, writeItem } from '@metro-labs/client/platform';
import { effortAllowed, effortOf, useKeptChoice } from './chat-effort.js';
import type { ChatModelView } from './chat-model.js';

const CHAT_MODEL_SINCE = '0.1.0-beta.353';
const KEY = 'metro.chat.model:';

export type ModelChoice = ChatModel | null;

export interface KeptModel {
  pick: ModelChoice;
  seen: number;
}

function parsed(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

const seenOf = (raw: unknown): number | null => (typeof raw === 'number' && Number.isSafeInteger(raw) && raw >= 0 ? raw : null);

function keptOf(raw: unknown): KeptModel | null {
  if (!isRecord(raw)) return null;
  const seen = seenOf(raw.seen);
  const pick = chatModelOf(raw);
  if (pick !== null) return { pick, seen: seen ?? 0 };
  return seen === null ? null : { pick: null, seen };
}

export function keptModelOf(chat: string): KeptModel | null {
  const kept = readItem(`${KEY}${chat}`);
  return kept === null ? null : keptOf(parsed(kept));
}

export const modelOf = (chat: string): ModelChoice => keptModelOf(chat)?.pick ?? null;

function keptText(pick: ModelChoice, seen: number): string | null {
  if (pick === null) return seen === 0 ? null : JSON.stringify({ seen });
  return JSON.stringify({ connection: pick.connection, model: pick.model, seen });
}

export function keepModel(chat: string, pick: ModelChoice, seen = 0): void {
  writeItem(`${KEY}${chat}`, keptText(pick, seen));
}

const keepKept = (chat: string, kept: KeptModel | null): void => {
  keepModel(chat, kept?.pick ?? null, kept?.seen ?? 0);
};

export const useChatModelChoice = (chat: string): [KeptModel | null, (kept: KeptModel | null) => void] => useKeptChoice(chat, keptModelOf, keepKept);

export const modelAllowed = (status: ServerStatus | undefined): boolean => !olderThan(status?.version ?? null, CHAT_MODEL_SINCE);

export const modelFor = (status: ServerStatus | undefined, pick: ModelChoice): ModelChoice => (modelAllowed(status) ? pick : null);

export type ChoiceMode = 'name' | 'effort' | 'full';

export function choiceMode(status: ServerStatus | undefined): ChoiceMode {
  if (modelAllowed(status)) return 'full';
  return effortAllowed(status) ? 'effort' : 'name';
}

export type ChoiceScope = 'chat' | 'new';

export function choiceLabel(shown: ChatModelView, effort: string | null, caveat: string | null = null): string {
  if (shown.kind !== 'shown') return `Effort: ${effort ?? 'Default'}`;
  const named = `${shown.label}${shown.zdr ? ', zero data retention' : ''}`;
  const base = effort === null ? `Model: ${named}` : `Model and effort: ${named}, ${effort}`;
  return shown.zdr && caveat !== null ? `${base}. ${caveat}` : base;
}

export const sameModel = (a: ModelChoice, b: ModelChoice): boolean => (a === null || b === null ? a === b : a.connection === b.connection && a.model === b.model);

const shownModels = new Map<string, ModelChoice>();

export function noteShownModel(chat: string, pick: ModelChoice): void {
  shownModels.set(chat, pick);
}

const turnModelOf = (chat: string): ModelChoice => (shownModels.has(chat) ? (shownModels.get(chat) ?? null) : modelOf(chat));

export function chatChoiceOf(chat: string): TurnChoice {
  const effort = effortOf(chat);
  const model = turnModelOf(chat);
  return { ...(effort === null ? {} : { effort }), ...(model === null ? {} : { model }) };
}
