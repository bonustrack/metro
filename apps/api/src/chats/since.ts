import { createHash } from 'node:crypto';
import { EARLIER_MAX } from '../db/chat-window.js';
import type { ChatPlace } from '../db/chat-reads.js';
import type { MessageView, PageTickets } from './model.js';
import type { ChatPage, ChatWindow } from './read.js';

const TAIL_MAX = 32;
const SHORT = 16;

export interface ReadAsk {
  known: string | null;
  partial: boolean;
  base: string | null;
}

export interface SameChat extends PageTickets {
  same: true;
  rev: string;
  place: ChatPlace | null;
}

type Sections = Pick<ChatPage, 'people' | 'spend' | 'models' | 'replyModels'>;

export interface PartialChat extends PageTickets, Partial<Sections> {
  partial: true;
  rev: string;
  base: string;
  from: number;
  after: number;
  total: number;
  chat: ChatPage['chat'];
  messages: MessageView[];
  place: ChatPlace | null;
  channel?: ChatPage['channel'];
}

export type ChatRead = (ChatPage & { rev: string; base?: string }) | SameChat | PartialChat;

interface Base {
  from: number;
  stableTo: number;
  upTo: number;
  stable: string;
  tail: string[];
  parts: string[];
}

const KNOWN = /[?&]known=([A-Za-z0-9_-]{43})(?:&|$)/;
const BASE_ASKED = /[?&]base=([0-9A-Za-z_.-]{1,1024})(?:&|$)/;
const BASE = /^(\d{1,9})\.(\d{1,9})\.(\d{1,9})\.([A-Za-z0-9_-]{43})\.((?:[A-Za-z0-9_-]{16}){0,32})\.((?:[A-Za-z0-9_-]{16}){5})$/;

export const knownRev = (url: string): string | null => KNOWN.exec(url)?.[1] ?? null;

export const readAskOf = (url: string): ReadAsk => ({ known: knownRev(url), partial: /[?&]partial=1(?:&|$)/.test(url), base: BASE_ASKED.exec(url)?.[1] ?? null });

const digest = (value: unknown): string => createHash('sha256').update(JSON.stringify(value)).digest('base64url');

const revOf = (page: ChatPage): string => digest([page.chat, page.messages, page.people, page.spend, page.models, page.replyModels, ...(page.channel === undefined ? [] : [page.channel])]);

const partsOf = (page: ChatPage): string[] => [page.chat.id, page.people, page.spend, page.models, page.replyModels].map((value) => digest(value).slice(0, SHORT));

const tickets = (page: ChatPage): PageTickets => ({ ticket: page.ticket, ...(page.watch === undefined ? {} : { watch: page.watch }) });

const sameOf = (page: ChatPage, rev: string): SameChat => ({ same: true, rev, ...tickets(page), place: page.place });

export function sinceKnown(page: ChatPage, known: string | null): ChatRead {
  const rev = revOf(page);
  return rev === known ? sameOf(page, rev) : { ...page, rev };
}

const stableDigest = (chat: string, from: number, stableTo: number, fps: readonly string[]): string => digest([chat, from, stableTo, fps]);

function tailStart(views: readonly MessageView[]): number {
  const start = Math.max(0, views.length - TAIL_MAX);
  const first = views[start]?.seq ?? 0;
  return views.slice(start).every((m, index) => m.seq === first + index) ? start : views.length;
}

function newBase(page: ChatPage, from: number, fps: readonly string[], parts: readonly string[]): string {
  const views = page.messages;
  const start = tailStart(views);
  const upTo = views.at(-1)?.seq ?? from - 1;
  const stableTo = (views[start]?.seq ?? upTo + 1) - 1;
  const stable = stableDigest(page.chat.id, from, stableTo, fps.slice(0, start));
  const tail = fps.slice(start).map((fp) => fp.slice(0, SHORT));
  return [from, stableTo, upTo, stable, tail.join(''), parts.join('')].join('.');
}

const chunks = (text: string): string[] => text.match(/.{16}/g) ?? [];

function baseOf(text: string | null): Base | null {
  const found = text === null ? null : BASE.exec(text);
  if (found === null) return null;
  const at = (index: number): string => found[index] ?? '';
  const base = { from: Number(at(1)), stableTo: Number(at(2)), upTo: Number(at(3)), stable: at(4), tail: chunks(at(5)), parts: chunks(at(6)) };
  return base.from >= 1 && base.stableTo >= base.from - 1 && base.upTo - base.stableTo === base.tail.length ? base : null;
}

async function stableHeld(base: Base, chat: string, window: ChatWindow, views: readonly MessageView[], fps: readonly string[]): Promise<boolean> {
  if (base.stableTo < window.from) return true;
  if (window.from - base.from > EARLIER_MAX) return false;
  const earlier = window.from > base.from ? await window.earlier(base.from) : [];
  const own = fps.filter((_, index) => (views[index]?.seq ?? Infinity) <= base.stableTo);
  return stableDigest(chat, base.from, base.stableTo, [...earlier.map(digest), ...own]) === base.stable;
}

function changedTail(base: Base, from: number, views: readonly MessageView[], fps: readonly string[]): MessageView[] | null {
  const bySeq = new Map(views.map((view, index) => [view.seq, { view, fp: fps[index] ?? '' }]));
  const changed: MessageView[] = [];
  for (const [index, held] of base.tail.entries()) {
    const seq = base.stableTo + 1 + index;
    const now = bySeq.get(seq);
    if (seq < from) continue;
    if (now === undefined) return null;
    if (now.fp.slice(0, SHORT) !== held) changed.push(now.view);
  }
  return changed;
}

async function changedSince(base: Base, page: ChatPage, window: ChatWindow, fps: readonly string[]): Promise<MessageView[] | null> {
  const views = page.messages;
  if (window.from < base.from || !(await stableHeld(base, page.chat.id, window, views, fps))) return null;
  const changed = changedTail(base, window.from, views, fps);
  return changed === null ? null : [...changed, ...views.filter((m) => m.seq > base.upTo)];
}

function sectionsChanged(page: ChatPage, held: readonly string[], now: readonly string[]): Partial<Sections> {
  return {
    ...(now[1] === held[1] ? {} : { people: page.people }),
    ...(now[2] === held[2] ? {} : { spend: page.spend }),
    ...(now[3] === held[3] ? {} : { models: page.models }),
    ...(now[4] === held[4] ? {} : { replyModels: page.replyModels }),
  };
}

export async function answerRead(page: ChatPage, window: ChatWindow, ask: ReadAsk): Promise<ChatRead> {
  const rev = revOf(page);
  if (rev === ask.known) return sameOf(page, rev);
  if (!ask.partial) return { ...page, rev };
  const fps = page.messages.map(digest);
  const parts = partsOf(page);
  const base = newBase(page, window.from, fps, parts);
  const held = baseOf(ask.base);
  const messages = held === null || held.parts[0] !== parts[0] ? null : await changedSince(held, page, window, fps);
  if (held === null || messages === null) return { ...page, rev, base };
  return { partial: true, rev, base, from: window.from, after: held.upTo, total: page.messages.length, chat: page.chat, messages, ...sectionsChanged(page, held.parts, parts), ...tickets(page), place: page.place, ...(page.channel === undefined ? {} : { channel: page.channel }) };
}
