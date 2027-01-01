import { readFileSync } from 'node:fs';
import { chatModelOf, isChatEffort, type ChatSender } from '@metro-labs/core/chat';
import { chatAsidesOf } from '@metro-labs/core/chat-mentions';
import type { SessionMessage } from '@metro-labs/core/chat-sessions';
import { isRecord } from '@metro-labs/core/is-record';
import { errMsg, log } from '@metro-labs/core/log';
import { writeSecure } from '@metro-labs/core/secure-fs';
import type { MissingFile, TurnFile } from './files.js';
import type { TurnInput } from './queue.js';

export type Cut = 'cut' | 'failed';

export interface OpenInput {
  input: TurnInput;
  told: boolean;
}

export interface UnfinishedChat {
  last: TurnInput;
  open: OpenInput[];
  tries: number[];
  why: Cut;
  working: boolean;
  answered: TurnInput | null;
}

const TRIES_KEPT = 20;

const isFile = (raw: unknown): raw is TurnFile => isMissing(raw) && 'path' in raw && typeof raw.path === 'string';
const isMissing = (raw: unknown): raw is MissingFile => isRecord(raw) && typeof raw.name === 'string' && typeof raw.type === 'string' && typeof raw.size === 'number';

function senderOf(raw: unknown): ChatSender | null {
  if (!isRecord(raw) || typeof raw.name !== 'string') return null;
  return { name: raw.name, email: typeof raw.email === 'string' ? raw.email : null, ...(raw.guest === true ? { guest: true } : raw.admin === true ? { admin: true } : {}) };
}

const listOf = <T>(raw: unknown, is: (one: unknown) => one is T): T[] => (Array.isArray(raw) ? raw.filter(is) : []);

function viaOf(raw: unknown): { via?: SessionMessage } {
  return isRecord(raw) && typeof raw.chat === 'string' && typeof raw.title === 'string' && typeof raw.name === 'string' ? { via: { chat: raw.chat, title: raw.title, name: raw.name } } : {};
}

function inputOf(raw: unknown): TurnInput | null {
  const from = isRecord(raw) ? senderOf(raw.from) : null;
  if (!isRecord(raw) || from === null || typeof raw.id !== 'string' || typeof raw.chat !== 'string' || typeof raw.author !== 'string' || typeof raw.prompt !== 'string') return null;
  return {
    id: raw.id,
    chat: raw.chat,
    author: raw.author,
    prompt: raw.prompt,
    from,
    files: listOf(raw.files, isFile),
    missing: listOf(raw.missing, isMissing),
    asides: chatAsidesOf(raw.asides),
    effort: isChatEffort(raw.effort) ? raw.effort : null,
    model: chatModelOf(raw.model),
    ...viaOf(raw.via),
  };
}

function openOf(raw: unknown): OpenInput[] {
  const input = isRecord(raw) ? inputOf(raw.input) : null;
  return input === null || !isRecord(raw) ? [] : [{ input, told: raw.told === true }];
}

function chatOf(raw: unknown): UnfinishedChat | null {
  const last = isRecord(raw) ? inputOf(raw.last) : null;
  if (!isRecord(raw) || last === null) return null;
  return { last, open: Array.isArray(raw.open) ? raw.open.flatMap(openOf) : [], tries: listOf(raw.tries, (at) => typeof at === 'number'), why: raw.why === 'failed' ? 'failed' : 'cut', working: raw.working === true, answered: isRecord(raw.answered) ? inputOf(raw.answered) : null };
}

export class Unfinished {
  private readonly chats = new Map<string, UnfinishedChat>();

  constructor(private readonly file: string | null) {
    this.read();
  }

  ids(): string[] {
    return [...this.chats.keys()];
  }

  get(chat: string): UnfinishedChat | undefined {
    return this.chats.get(chat);
  }

  chatOf(id: string): string | null {
    for (const [chat, { open }] of this.chats) if (open.some((one) => one.input.id === id)) return chat;
    return null;
  }

  took(input: TurnInput): void {
    const known = this.chats.get(input.chat);
    const open = (known?.open ?? []).filter((one) => one.input.id !== input.id);
    this.put(input.chat, { tries: [], why: 'cut', working: false, answered: null, ...known, last: input, open: [...open, { input, told: false }] });
  }

  withdrawn(chat: string, id: string): void {
    const known = this.chats.get(chat);
    if (known === undefined) return;
    const open = known.open.filter((one) => one.input.id !== id);
    const last = known.last.id === id ? (open.at(-1)?.input ?? known.answered) : known.last;
    if (last === null) this.drop(chat);
    else this.put(chat, { ...known, last, open });
  }

  answered(chat: string, ids: readonly string[]): void {
    const isIn = ({ input }: OpenInput): boolean => ids.includes(input.id);
    this.change(chat, (known) => ({ ...known, open: known.open.filter((one) => !isIn(one)), answered: known.open.findLast(isIn)?.input ?? known.answered }));
  }

  told(chat: string, ids: readonly string[], why: Cut): void {
    this.change(chat, (known) => ({ ...known, why, open: known.open.map((one) => (ids.includes(one.input.id) ? { ...one, told: true } : one)) }));
  }

  tried(chat: string, at: number): void {
    this.change(chat, (known) => ({ ...known, tries: [...known.tries, at].slice(-TRIES_KEPT), why: 'cut', working: true }));
  }

  working(chat: string): void {
    if (this.chats.get(chat)?.working === false) this.change(chat, (known) => ({ ...known, working: true }));
  }

  need(chat: string): UnfinishedChat | undefined {
    const known = this.chats.get(chat);
    if (known === undefined || known.open.length > 0 || known.working) return known;
    this.drop(chat);
    return undefined;
  }

  drop(chat: string): void {
    if (this.chats.delete(chat)) this.write();
  }

  clear(): void {
    this.chats.clear();
    this.write();
  }

  private change(chat: string, step: (known: UnfinishedChat) => UnfinishedChat): void {
    const known = this.chats.get(chat);
    if (known !== undefined) this.put(chat, step(known));
  }

  private put(chat: string, next: UnfinishedChat): void {
    this.chats.set(chat, next);
    this.write();
  }

  private read(): void {
    if (this.file === null) return;
    try {
      const raw: unknown = JSON.parse(readFileSync(this.file, 'utf8'));
      for (const [chat, value] of Object.entries(isRecord(raw) && isRecord(raw.chats) ? raw.chats : {})) {
        const entry = chatOf(value);
        if (entry !== null && entry.last.chat === chat) this.chats.set(chat, entry);
      }
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') log.warn({ err: errMsg(err) }, 'chat: the list of unfinished chats could not be read, so none of them goes on by itself');
    }
  }

  private write(): void {
    if (this.file === null) return;
    try {
      writeSecure(this.file, JSON.stringify({ version: 1, chats: Object.fromEntries(this.chats) }));
    } catch (err) {
      log.warn({ err: errMsg(err) }, 'chat: the list of unfinished chats could not be kept, so a restart now would not go on with them');
    }
  }
}
