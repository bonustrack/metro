import type { SentModel } from '@metro-labs/core/chat';
import type { ChatMessage } from '@metro-labs/client/api/chats';
import type { ServerStatus } from '@metro-labs/client/api/servers';
import { olderThan } from '@metro-labs/client/api/version';
import { sameDay } from './chat-words.js';

const CHAT_QUEUE_SINCE = '0.1.0-beta.349';

export const queueAllowed = (status: ServerStatus | undefined): boolean => status !== undefined && status.state === 'live' && !olderThan(status.version, CHAT_QUEUE_SINCE);

type ComposerAction = 'stop' | 'send';

export const composerAction = (stoppable: boolean, filled: boolean, sendWhileAnswering: boolean): ComposerAction => (stoppable && !(sendWhileAnswering && filled) ? 'stop' : 'send');

export function answeredIds(messages: readonly ChatMessage[]): Set<string> {
  const ids = new Set<string>();
  for (const message of messages) {
    if (message.role === 'assistant' && message.replyTo !== null) ids.add(message.replyTo);
    if (message.role === 'user' && message.answeredBy !== null) ids.add(message.id);
  }
  return ids;
}

export function pendingRun(messages: readonly ChatMessage[]): ChatMessage[] {
  const answered = answeredIds(messages);
  const asked = messages.filter((message) => message.role === 'user' && message.aside !== true);
  let last = -1;
  asked.forEach((message, index) => {
    if (answered.has(message.id)) last = index;
  });
  return asked.slice(last + 1);
}

export const joinedNext = ({ role, reply }: ChatMessage): boolean =>
  role === 'assistant' && reply?.state === 'done' && reply.parts.every((part) => part.type === 'text' && part.text.trim() === '');

function anchorsOf(messages: readonly ChatMessage[]): Map<string, string> {
  const repliesTo = new Map<string, string[]>();
  for (const message of messages) {
    if (message.role === 'assistant' && message.replyTo !== null) repliesTo.set(message.replyTo, [...(repliesTo.get(message.replyTo) ?? []), message.id]);
  }
  const anchors = new Map<string, string>();
  for (const message of messages) {
    if (message.role !== 'user') continue;
    for (const reply of repliesTo.get(message.id) ?? []) anchors.set(reply, message.id);
    if (message.answeredBy !== null) anchors.set(message.answeredBy, message.id);
  }
  return anchors;
}

function askedAt(messages: readonly ChatMessage[]): Map<string, number> {
  const asked = new Map<string, number>();
  for (const { id, role, at, answeredBy } of messages) {
    if (role !== 'user') continue;
    asked.set(id, at);
    if (answeredBy !== null && !asked.has(answeredBy)) asked.set(answeredBy, at);
  }
  return asked;
}

export function replyWaits(messages: readonly ChatMessage[]): Map<string, number> {
  const asked = askedAt(messages);
  const waits = new Map<string, number>();
  for (const { id, at, replyTo, reply } of messages) {
    const since = asked.get(id) ?? asked.get(replyTo ?? '');
    if (since !== undefined && reply?.ms !== undefined) waits.set(id, Math.max(reply.ms, at - since));
  }
  return waits;
}

export const retryList = (run: readonly ChatMessage[], target: ChatMessage, queue: boolean): readonly ChatMessage[] => (queue ? run : [target]).filter((message) => message.via === undefined);

export function threadOrder(messages: readonly ChatMessage[]): ChatMessage[] {
  const anchors = anchorsOf(messages);
  const under = new Map<string, ChatMessage[]>();
  const kept: ChatMessage[] = [];
  for (const message of messages) {
    const anchor = message.role === 'assistant' ? anchors.get(message.id) : undefined;
    if (anchor === undefined) kept.push(message);
    else under.set(anchor, [...(under.get(anchor) ?? []), message]);
  }
  return kept.flatMap((message) => [message, ...(under.get(message.id) ?? [])]);
}

export const firstAnchor = (run: readonly ChatMessage[], target: ChatMessage | null, handing: boolean): string | null => (target !== null && handing ? target.id : (run.at(-1)?.id ?? null));

export function liveAnchor(messages: readonly ChatMessage[], answers: readonly string[], guess: string | null): string | null {
  const answered = new Set(answers);
  let anchor: string | null = null;
  for (const message of messages) if (answered.has(message.id)) anchor = message.id;
  return anchor ?? guess;
}

export interface ModelSwitch {
  from: SentModel;
  to: SentModel;
}

export function modelSwitches(messages: readonly ChatMessage[]): Map<string, ModelSwitch> {
  const switches = new Map<string, ModelSwitch>();
  let last: SentModel | null = null;
  for (const message of messages) {
    if (message.role !== 'user' || message.model === null) continue;
    if (last !== null && last.id !== message.model.id) switches.set(message.id, { from: last, to: message.model });
    last = message.model;
  }
  return switches;
}

export function dayBreaks(messages: readonly ChatMessage[]): Set<string> {
  const breaks = new Set<string>();
  let latest: number | null = null;
  for (const message of messages) {
    if (latest !== null && message.at > latest && !sameDay(latest, message.at)) breaks.add(message.id);
    latest = latest === null ? message.at : Math.max(latest, message.at);
  }
  return breaks;
}
