import { CHAT_ERROR_MAX, clip } from '@metro-labs/core/chat';
import { isRecord } from '@metro-labs/core/is-record';
import type { ChatChoice } from './chat-headers.js';
import type { Outcome, Reply } from './chat-reply.js';
import type { ChatRequest } from './chat-request.js';
import type { CodexInput } from './codex-input.js';

const FAILED = 'The agent could not finish this reply.';
export const DONE: Outcome = { state: 'done', error: null };
export const STOPPED: Outcome = { state: 'stopped', error: null };

export interface Entry {
  reply: Reply | null;
  request: ChatRequest | null;
  text: string;
  choice: ChatChoice;
  input?: CodexInput[];
  steerable: boolean;
}

export class CodexTurn {
  id: string | null = null;

  constructor(public reply: Reply, readonly owners: string[], readonly choice: ChatChoice) {}

  get person(): boolean {
    return this.reply.kind === 'turn';
  }
}

export const sameChoice = (a: ChatChoice, b: ChatChoice): boolean =>
  a.effort === b.effort && a.model?.connection === b.model?.connection && a.model?.model === b.model?.model;

const said = (value: unknown): string | null => (typeof value === 'string' && value.trim() !== '' ? value.trim() : null);

function innerMessage(text: string): string | null {
  const at = text.indexOf('{');
  if (at < 0) return null;
  try {
    const body: unknown = JSON.parse(text.slice(at));
    if (!isRecord(body)) return null;
    return (isRecord(body.error) ? said(body.error.message) : null) ?? said(body.message) ?? said(body.detail);
  } catch {
    return null;
  }
}

export const readableError = (text: string): string => clip(innerMessage(text) ?? text, CHAT_ERROR_MAX);

export const errorText = (raw: unknown): string | null => (isRecord(raw) ? said(raw.message) : said(raw));

export function turnOutcome(info: Record<string, unknown>, stopping: boolean, lastError: string | null): Outcome {
  if (stopping || info.status === 'interrupted') return STOPPED;
  if (info.status !== 'failed') return DONE;
  return { state: 'error', error: readableError(errorText(info.error) ?? lastError ?? FAILED) };
}

const count = (value: unknown): number => (typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : 0);

export function lastUsage(params: Record<string, unknown>): { input: number; output: number } {
  const usage = isRecord(params.tokenUsage) && isRecord(params.tokenUsage.last) ? params.tokenUsage.last : {};
  return { input: count(usage.inputTokens), output: count(usage.outputTokens) };
}

export const idOf = (value: unknown): string | null => (isRecord(value) && typeof value.id === 'string' && value.id !== '' ? value.id : null);
