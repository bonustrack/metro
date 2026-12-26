import { CHAT_QUEUE_MAX } from '@metro-labs/core/chat';
import { newId } from '@metro-labs/core/ids';
import { errMsg, log } from '@metro-labs/core/log';
import type { TurnInput } from './queue.js';
import type { Cut, OpenInput, Unfinished, UnfinishedChat } from './unfinished.js';

const HOUR_MS = 60 * 60_000;
const TRIES_AN_HOUR = 3;
const TRIES_MAX = 10;
const WAITS_MAX = 40;
const FIRST_MS = 5_000;
const AGAIN_MS = 30_000;
const STEP_MS = 3_000;
const FAILED_TRIES = 2;
const FAILED_MS = 60_000;

export const GAVE_UP = 'This work was interrupted several times, so Metro stopped starting it again. It is not finished. Write here to go on with it.';

const WHY: Record<Cut, string> = {
  cut: 'Metro: the session of this chat was cut before its work was finished (this server or Metro restarted, or the session ended early). Every worker and background command it had running has stopped, and nobody else will go on with them.',
  failed: 'Metro: your last reply in this chat ended with an error before its work was finished.',
};
const CARRY_ON = 'Go on now, without waiting for the person: check what is already done, start again only what is missing, and carry the work through to its end. If this server ran out of memory, run heavy commands one at a time and smaller. If the person had stopped this work, or nothing is left to do, say so in one short sentence and stop.';
const OPEN = 'The messages below did not get a full answer: answer them now.';

export const goOnNote = (why: Cut, open: boolean): string => [WHY[why], CARRY_ON, ...(open ? [OPEN] : [])].join(' ');

function byAuthor(open: readonly OpenInput[]): OpenInput[][] {
  const groups = new Map<string, OpenInput[]>();
  for (const one of open) groups.set(one.input.author, [...(groups.get(one.input.author) ?? []), one]);
  return [...groups.values()];
}

function goOnInput(last: TurnInput, open: readonly OpenInput[], why: Cut): TurnInput {
  const kept = open.slice(-(CHAT_QUEUE_MAX - 1)).map((one) => one.input);
  const from = kept.at(-1) ?? last;
  const untold = open.filter((one) => !one.told).map((one) => one.input.id);
  const reply = untold.at(-1);
  const covers = open.map((one) => one.input.id);
  return {
    id: reply ?? newId(),
    chat: last.chat,
    author: from.author,
    prompt: '',
    from: from.from,
    effort: from.effort ?? null,
    model: from.model ?? null,
    goOn: { note: goOnNote(why, kept.length > 0), open: kept, after: from.id, answers: untold, covers, post: reply === undefined },
  };
}

export function goOnInputs({ last, open, why }: UnfinishedChat): TurnInput[] {
  return open.length === 0 ? [goOnInput(last, [], why)] : byAuthor(open).map((group) => goOnInput(last, group, why));
}

export interface GoOnHooks {
  load: (chat: string) => Promise<void>;
  route: (input: TurnInput) => void;
  gaveUp: (chat: string, after: string) => void;
  now: () => number;
  firstMs?: number;
  againMs?: number;
}

export class GoOn {
  private readonly waiting = new Map<string, ReturnType<typeof setTimeout> | null>();
  private closed = false;

  constructor(private readonly left: Unfinished, private readonly hooks: GoOnHooks) {
    for (const chat of left.ids()) if (left.need(chat) !== undefined) this.waiting.set(chat, null);
  }

  restore(): void {
    const chats = [...this.waiting].filter(([, timer]) => timer === null).map(([chat]) => chat);
    if (chats.length > 0) log.info({ chats: chats.length }, 'chat: Metro stopped while these chats still worked, so each goes on by itself');
    chats.forEach((chat, i) => { this.wait(chat, this.firstMs + i * STEP_MS, 0); });
  }

  waits(chat: string): boolean {
    return this.waiting.has(chat);
  }

  later(chat: string): void {
    const entry = this.closed || this.waiting.has(chat) ? undefined : this.left.need(chat);
    if (entry === undefined) return;
    if (entry.why === 'cut') this.wait(chat, this.firstMs, 0);
    else if (entry.tries.length < FAILED_TRIES) this.wait(chat, this.hooks.firstMs ?? FAILED_MS * (entry.tries.length + 1), 0);
    else this.left.drop(chat);
  }

  wrote(chat: string): void {
    if (!this.waiting.has(chat)) return;
    if (this.left.get(chat)?.why === 'failed') {
      this.forget(chat);
      return;
    }
    try {
      this.now(chat);
    } catch (err) {
      log.info({ err: errMsg(err), chat }, 'chat: this chat cannot go on with its unfinished work yet, so Metro tries again soon');
      this.wait(chat, this.hooks.againMs ?? AGAIN_MS, 0);
    }
  }

  close(forget: boolean): void {
    this.closed = true;
    for (const timer of this.waiting.values()) if (timer !== null) clearTimeout(timer);
    this.waiting.clear();
    if (forget) this.left.clear();
  }

  forget(chat: string): void {
    this.unwait(chat);
    this.left.drop(chat);
  }

  now(chat: string): void {
    if (!this.waiting.has(chat)) return;
    this.unwait(chat);
    const entry = this.left.get(chat);
    if (entry === undefined) return;
    const at = this.hooks.now();
    if (entry.tries.length >= TRIES_MAX || entry.tries.filter((one) => at - one < HOUR_MS).length >= TRIES_AN_HOUR) {
      log.warn({ chat, tries: entry.tries.length }, 'chat: this work was interrupted too often, so Metro does not start it again');
      this.left.drop(chat);
      this.hooks.gaveUp(chat, entry.last.id);
      return;
    }
    const inputs = goOnInputs(entry);
    for (const input of inputs) this.hooks.route(input);
    this.left.tried(chat, at);
    log.info({ chat, why: entry.why, unanswered: entry.open.length, tries: entry.tries.length + 1 }, 'chat: this chat goes on with its unfinished work by itself');
  }

  private get firstMs(): number {
    return this.hooks.firstMs ?? FIRST_MS;
  }

  private unwait(chat: string): void {
    const timer = this.waiting.get(chat);
    if (timer !== undefined && timer !== null) clearTimeout(timer);
    this.waiting.delete(chat);
  }

  private wait(chat: string, ms: number, waits: number): void {
    this.waiting.set(chat, setTimeout(() => { this.step(chat, waits); }, ms));
  }

  private step(chat: string, waits: number): void {
    this.hooks.load(chat)
      .then(() => { this.now(chat); })
      .catch((err: unknown) => {
        if (this.closed || this.left.get(chat) === undefined) return;
        if (waits >= WAITS_MAX) {
          log.warn({ err: errMsg(err), chat }, 'chat: this chat could not go on with its unfinished work, so it is left as it is');
          this.forget(chat);
          return;
        }
        log.info({ err: errMsg(err), chat }, 'chat: this chat cannot go on with its unfinished work yet, so Metro tries again soon');
        this.wait(chat, this.hooks.againMs ?? AGAIN_MS, waits + 1);
      });
  }
}
