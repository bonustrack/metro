import { useSyncExternalStore } from 'react';
import type { ChatFile } from '@metro-labs/core/chat';

export interface Send {
  ticket: string;
  text: string;
  files: readonly ChatFile[];
  context?: string | null;
  tried?: boolean;
}

export const heldAs = (id: string, agent?: string): string => (agent === undefined ? id : `${agent}:${id}`);

const waiting = new Map<string, Send>();
const forWatch = new Map<string, string>();
const listeners = new Set<() => void>();
let version = 0;

function keep(message: string, send: Send, leftIn: string | null): void {
  waiting.set(message, send);
  if (leftIn === null) forWatch.delete(message);
  else forWatch.set(message, leftIn);
  version += 1;
  for (const listener of listeners) listener();
}

export function rememberSend(message: string, ticket: string, text: string, files: readonly ChatFile[] = [], context: string | null = null): void {
  keep(message, { ticket, text, files, context }, null);
}

export function takeSend(message: string): Send | null {
  const send = waiting.get(message) ?? null;
  waiting.delete(message);
  forWatch.delete(message);
  return send;
}

export function pullSend(message: string): () => void {
  const leftIn = forWatch.get(message) ?? null;
  const send = takeSend(message);
  return () => { if (send !== null) keep(message, send, leftIn); };
}

export const hasSend = (message: string): boolean => waiting.has(message);

export function leaveForWatch(chat: string, message: string, send: Send): void {
  keep(message, { ...send, tried: true }, chat);
}

export const leftForWatch = (message: string): boolean => forWatch.has(message);

export const leftInChat = (chat: string): boolean => [...forWatch.values()].includes(chat);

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
