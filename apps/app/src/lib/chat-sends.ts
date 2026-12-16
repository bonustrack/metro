import { useSyncExternalStore } from 'react';
import type { ChatFile } from '@metro-labs/core/chat';

export interface Send {
  ticket: string;
  text: string;
  files: readonly ChatFile[];
  context?: string | null;
}

const waiting = new Map<string, Send>();
const forWatch = new Set<string>();
const listeners = new Set<() => void>();
let version = 0;

function keep(message: string, send: Send, watchOnly: boolean): void {
  waiting.set(message, send);
  if (watchOnly) forWatch.add(message);
  else forWatch.delete(message);
  version += 1;
  for (const listener of listeners) listener();
}

export function rememberSend(message: string, ticket: string, text: string, files: readonly ChatFile[] = [], context: string | null = null): void {
  keep(message, { ticket, text, files, context }, false);
}

export function takeSend(message: string): Send | null {
  const send = waiting.get(message) ?? null;
  waiting.delete(message);
  forWatch.delete(message);
  return send;
}

export const hasSend = (message: string): boolean => waiting.has(message);

export function leaveForWatch(message: string, send: Send): void {
  keep(message, send, true);
}

export const leftForWatch = (message: string): boolean => forWatch.has(message);

const subscribe = (listener: () => void): (() => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};

export function useSendsVersion(): number {
  return useSyncExternalStore(
    subscribe,
    () => version,
  );
}

const goOns = new Map<string, string[]>();

export function holdGoOn(message: string, text: string): void {
  const held = goOns.get(message) ?? [];
  if (!held.includes(text)) goOns.set(message, [...held, text]);
}

export function takeGoOns(message: string): string[] {
  const held = goOns.get(message) ?? [];
  goOns.delete(message);
  return held;
}
