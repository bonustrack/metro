import { CHAT_ERROR_MAX, clip } from '@metro-labs/core/chat';
import { isRecord } from '@metro-labs/core/is-record';
import type { ChatChoice } from './chat-headers.js';
import type { Outcome, Reply } from './chat-reply.js';
import type { ChatRequest } from './chat-request.js';
import type { CodexInput } from './codex-input.js';

const FAILED = 'The agent could not finish this reply.';
export const DONE: Outcome = { state: 'done', error: null };
export const STOPPED: Outcome = { state: 'stopped', error: null };
export const NO_HOOKS = { placed: (): undefined => undefined, result: (): null => null, held: (): boolean => false };

export interface Entry {
  reply: Reply | null;
  request: ChatRequest | null;
  text: string;
  choice: ChatChoice;
  input?: CodexInput[];
  steerable: boolean;
}

export const personEntry = (request: ChatRequest, reply: Reply): Entry => ({ reply, request, text: '', choice: { effort: request.effort, model: request.model }, steerable: true });

export function stopQueued(queue: Entry[]): void {
  for (const entry of queue.splice(0)) {
    if (entry.reply?.kind === 'turn') entry.reply.finish(STOPPED);
    else queue.push(entry);
  }
}

export function hurried(queue: Entry[], id: string): boolean {
  const at = queue.findIndex((entry) => entry.request !== null);
  if (at < 0 || queue[at]?.reply?.id !== id) return false;
  queue.unshift(...queue.splice(at, 1));
  return true;
}

export function dropQueued(queue: Entry[], id: string): boolean {
  const at = queue.findIndex((entry) => entry.request !== null && entry.reply?.id === id);
  return at >= 0 && queue.splice(at, 1).length > 0;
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
