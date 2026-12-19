import type { SentModel } from '@metro-labs/core/chat';
import type { HeldModel, ReplyModel, ReplyModels } from '@metro-labs/client/api/chat-reply-models';
import type { ChatMessage, ChatPage } from '@metro-labs/client/api/chats';
import { dayTimeOf } from './chat-words.js';
import { modelNames } from './chat-workers.js';

export interface OtherModel {
  model: string;
  connection: string | null;
  fallback: string;
}

export interface AnsweredBy {
  expected: SentModel;
  others: OtherModel[];
  partly: boolean;
  limited: boolean;
  held: HeldModel | null;
  at: number;
}

export type OtherName = (other: OtherModel, at: number) => string;

function otherModels(used: readonly ReplyModel[], expected: string, names: ReadonlyMap<string, string>): OtherModel[] {
  const found = new Map<string, OtherModel>();
  for (const { model, connection } of used) {
    const had = found.get(model);
    if (model === expected || (had !== undefined && had.connection !== null)) continue;
    found.set(model, { model, connection, fallback: names.get(model) ?? model });
  }
  return [...found.values()];
}

function askedModel(reply: ChatMessage | undefined, byId: ReadonlyMap<string, ChatMessage>): SentModel | null {
  if (reply?.role !== 'assistant' || reply.reply?.state !== 'done' || reply.replyTo === null) return null;
  return byId.get(reply.replyTo)?.model ?? null;
}

function answeredOf(turn: ReplyModels, byId: ReadonlyMap<string, ChatMessage>, names: ReadonlyMap<string, string>): AnsweredBy | null {
  const reply = byId.get(turn.message);
  const expected = askedModel(reply, byId);
  if (reply === undefined || expected === null) return null;
  const others = otherModels(turn.used, expected.id, names);
  if (others.length === 0) return null;
  const held = turn.held.find((one) => one.model === expected.id) ?? null;
  return { expected, others, partly: turn.used.some((one) => one.model === expected.id), limited: turn.limited.includes(expected.id), held, at: reply.at };
}

export function answeredReplies(messages: readonly ChatMessage[], replies: readonly ReplyModels[]): Map<string, AnsweredBy> {
  const found = new Map<string, AnsweredBy>();
  if (replies.length === 0) return found;
  const byId = new Map(messages.map((message) => [message.id, message]));
  const names = modelNames(messages);
  for (const turn of replies) {
    const one = answeredOf(turn, byId, names);
    if (one !== null) found.set(turn.message, one);
  }
  return found;
}

const listWords = (names: readonly string[]): string => (names.length <= 1 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} and ${names.at(-1) ?? ''}`);

const untilWords = ({ until }: HeldModel, at: number): string => (until === null ? '' : ` until ${dayTimeOf(until, at)}`);

function whyWords({ expected, limited, held, at }: AnsweredBy): string {
  if (held?.kind === 'limit') return `because ${expected.name} was at its limit${untilWords(held, at)}`;
  if (limited) return `because ${expected.name} was at its limit`;
  if (held?.kind === 'sign-in') return `because the account of ${expected.name} needed a new sign-in`;
  return `instead of ${expected.name}`;
}

export function answeredWords(answered: AnsweredBy, nameOf: OtherName): string {
  const { expected, others, partly } = answered;
  const names = others.map((other, at) => {
    const name = nameOf(other, at);
    return name === expected.name ? other.model : name;
  });
  return `${partly ? 'Partly answered' : 'Answered'} by ${listWords([...new Set(names)])} ${whyWords(answered)}.`;
}

export const SETTLE_POLL_MS = 4_000;
const SETTLE_WAIT_MS = 20_000;

export function replySettling(page: Pick<ChatPage, 'messages' | 'replyModels'> | undefined, now: number): boolean {
  const newest = page?.messages.filter((message) => message.role === 'assistant' && message.replyTo !== null).at(-1);
  const age = newest === undefined ? Number.POSITIVE_INFINITY : now - newest.at;
  return Math.abs(age) < SETTLE_WAIT_MS && page?.replyModels.some((one) => one.message === newest?.id) !== true;
}
