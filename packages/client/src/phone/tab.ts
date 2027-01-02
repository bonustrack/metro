import { isRecord } from '@metro-labs/core/is-record';
import { randomBytes } from '../platform.js';
import { PAGE_SCRIPT } from './page-script.js';
import { ANSWERS } from './page-answers.js';
import type { PageCalls } from './page/calls.js';
import { hostOf } from './rules.js';
import { Moved, StepError } from './turn.js';

const ANSWER_MS = 12_000;
const LOAD_MS = 20_000;
const DYING_MS = 1_500;
const BOX_MS = 800;
const DATA_MAX = 400_000;
const ONCE = new Set<keyof PageCalls>(['click', 'drag', 'type', 'set', 'key', 'scroll']);

export interface TabIo {
  inject: (tab: string, code: string) => void;
  open: (host: string) => boolean;
  changed: () => void;
}

interface Pending {
  code: string;
  once: boolean;
  done: (answer: Record<string, unknown>) => void;
  fail: (why: Error) => void;
}

export class Tab {
  url = '';
  title = '';
  doc = '';
  error = '';
  loading = false;
  progress = 0;
  canGoBack = false;
  canGoForward = false;
  fresh = true;
  asleep = false;
  visit = { url: '', count: 0 };
  notes: string[] = [];
  ready: Promise<void> = Promise.resolve();
  private broken = '';
  private left = '';
  private readonly nonce = Array.from(randomBytes(16), (byte) => byte.toString(16).padStart(2, '0')).join('');
  private readonly pending = new Map<number, Pending>();
  private committed: (() => void) | null = null;
  private serial = 0;
  private box = false;

  constructor(readonly id: string, private readonly io: TabIo, private readonly refs: { next: number }) {}

  get host(): string {
    return hostOf(this.url);
  }

  note(text: string): void {
    if (this.notes.length < 5 && !this.notes.includes(text)) this.notes.push(text);
  }

  load(url: string): Promise<void> {
    this.ready = this.commit(url);
    this.io.changed();
    return this.ready;
  }

  private async commit(url: string): Promise<void> {
    this.visit = { url, count: this.visit.count + 1 };
    this.asleep = false;
    this.error = '';
    this.broken = '';
    this.left = this.url;
    this.loading = true;
    this.progress = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    await new Promise<void>((resolve) => {
      this.committed = resolve;
      timer = setTimeout(() => { this.error = 'The site did not answer in 20 seconds.'; resolve(); }, LOAD_MS);
    });
    clearTimeout(timer);
    this.committed = null;
  }

  async call<K extends keyof PageCalls>(method: K, args: PageCalls[K]['args'], ms = ANSWER_MS): Promise<PageCalls[K]['result']> {
    const { host } = this;
    if (host === '') throw new StepError('No web page is open in this tab. Use open with a URL.');
    const id = ++this.serial;
    const code = `${PAGE_SCRIPT}(${JSON.stringify({ nonce: this.nonce, id, next: this.refs.next, host, method, args })});true;`;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const answer = await new Promise<Record<string, unknown>>((resolve, reject) => {
        timer = setTimeout(() => { reject(new StepError(this.silence())); }, ms);
        this.pending.set(id, { code, once: ONCE.has(method), done: resolve, fail: reject });
        this.io.inject(this.id, code);
      });
      if (answer.moved === true) throw new Moved();
      if (answer.ok !== true) throw new StepError(typeof answer.error === 'string' ? answer.error.slice(0, 1000) : 'The page did not do that. Take a snapshot.');
      const result = ANSWERS[method](answer.result);
      if (result === null) throw new StepError('The page gave an answer that makes no sense. Take a snapshot or a screenshot.');
      return result;
    } finally {
      clearTimeout(timer);
      this.pending.delete(id);
    }
  }

  private silence(): string {
    const said = this.io.open(this.host) ? this.notes.splice(0).join(' ') : 'The page shows a message box on the phone.';
    return this.box
      ? `${said} Only the person can answer it, and the page waits until then. Ask them in the chat.`
      : 'The page does not answer. It may be busy, or a message box may be open on the phone. Wait and try again, or ask the person to look.';
  }

  message(data: string, from: string): void {
    if (data.length > DATA_MAX || hostOf(from) !== this.host) return;
    let answer: unknown;
    try {
      answer = JSON.parse(data);
    } catch {
      return;
    }
    if (!isRecord(answer) || answer.nonce !== this.nonce) return;
    if (isRecord(answer.note)) this.dialog(answer.note);
    else if (typeof answer.id === 'number') this.receive(answer.id, answer);
  }

  private dialog({ kind, text }: Record<string, unknown>): void {
    if (typeof kind !== 'string' || typeof text !== 'string') return;
    this.box = kind !== 'closed';
    if (!this.box) return;
    this.note(`The page showed a message box (${kind.slice(0, 10)}) on the phone: "${text.slice(0, 300)}".`);
    setTimeout(() => { if (this.box) this.drop(new StepError(this.silence())); }, BOX_MS);
  }

  private receive(id: number, answer: Record<string, unknown>): void {
    const waiting = this.pending.get(id);
    if (waiting === undefined) return;
    if (answer.moved !== true) {
      if (typeof answer.title === 'string') this.title = answer.title.replace(/\s+/g, ' ').slice(0, 120);
      if (typeof answer.doc === 'string') this.doc = answer.doc.slice(0, 40);
      if (typeof answer.next === 'number' && answer.next > this.refs.next && answer.next < this.refs.next + 20_000) this.refs.next = Math.floor(answer.next);
    }
    waiting.done(answer);
  }

  private revive(): void {
    for (const { code, once, fail } of this.pending.values()) {
      if (once) setTimeout(() => { fail(new Moved()); }, DYING_MS);
      else this.io.inject(this.id, code);
    }
  }

  started(url: string, loading: boolean): void {
    if (hostOf(url) !== this.host) this.title = '';
    this.url = url;
    if (url !== this.broken) this.error = '';
    this.box = false;
    this.loading = loading;
    this.committed?.();
    this.revive();
  }

  ended(url: string, title: string): void {
    if (this.error === '') this.url = url;
    if (title !== '' && this.error === '') this.title = title.replace(/\s+/g, ' ').slice(0, 120);
    this.loading = false;
    if (url !== this.left) this.committed?.();
    this.revive();
  }

  failed(url: string, why: string): void {
    this.broken = url;
    this.error = /CLEARTEXT|ATS|App Transport/i.test(why) ? 'This phone opens only https pages. Try the https address.' : `The page could not be loaded: ${why.slice(0, 200)}.`;
    this.loading = false;
    this.committed?.();
    this.drop(new Moved());
  }

  drop(why: Error): void {
    for (const { fail } of this.pending.values()) fail(why);
  }
}
