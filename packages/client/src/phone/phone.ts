import type { PhoneCommand } from '@metro-labs/core/phone-browser';
import type { DrivenPhone, PhoneCursor, PhoneIo, Prompt } from './driven.js';
import { Driver } from './driver.js';
import { addressOf, hostOf, mayLoad, shortUrl } from './rules.js';
import { Shots } from './shots.js';
import type { SiteChoice, Sites } from './sites.js';
import { Tab } from './tab.js';
import { Moved, StepError, Turn } from './turn.js';

export const TABS_MAX = 4;
const ANSWER_MS = 2 * 60_000;
const POPUP_MS = 5_000;
const TAKEN = 'The person has control of the phone browser now, and you can do and see nothing in it. Ask them in the chat to tap Give back when they are done, then wait for them.';

export interface TabView {
  id: string;
  title: string;
  url: string;
  host: string;
  loading: boolean;
  progress: number;
  canGoBack: boolean;
  canGoForward: boolean;
  error: string;
  asleep: boolean;
  visit: { url: string; count: number };
}

export interface PhoneView {
  tabs: TabView[];
  active: string;
  control: 'agent' | 'person';
  step: string;
  prompt: Prompt | null;
  cursor: PhoneCursor;
}

export interface PhoneResult {
  ok: boolean;
  text: string;
  image?: string | undefined;
  end?: boolean;
}

export interface Nav {
  url: string;
  title: string;
  loading: boolean;
  canGoBack: boolean;
  canGoForward: boolean;
}

export class Phone implements DrivenPhone {
  view: PhoneView = { tabs: [], active: '', control: 'agent', step: '', prompt: null, cursor: { kind: 'move', x: 0.5, y: 0.5 } };
  tabs: Tab[] = [];
  active: Tab | null = null;
  readonly shots = new Shots();
  private turn: Turn | null = null;
  private answer: ((choice: SiteChoice | null) => void) | null = null;
  private actedAt = 0;
  private lastTab = 0;
  private readonly refs = { next: 1 };
  private readonly listeners = new Set<() => void>();

  constructor(readonly io: PhoneIo, readonly sites: Sites) {}

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  private show(change: Partial<PhoneView> = {}): void {
    const tabs = this.tabs.map(({ id, title, url, host, loading, progress, canGoBack, canGoForward, error, asleep, visit }) => ({ id, title, url, host, loading, progress, canGoBack, canGoForward, error, asleep, visit }));
    this.view = { ...this.view, ...change, tabs, active: this.active?.id ?? '' };
    for (const listener of this.listeners) listener();
  }

  say(step: string): void {
    this.show({ step });
  }

  acts(): void {
    this.actedAt = Date.now();
  }

  point(cursor: PhoneCursor): Promise<void> {
    this.show({ cursor });
    return this.io.arrive();
  }

  async run(command: PhoneCommand): Promise<PhoneResult> {
    if (this.view.control === 'person') return { ok: false, text: TAKEN };
    if (this.turn !== null) return { ok: false, text: 'Wait for the previous phone browser action to finish.' };
    const turn = new Turn();
    this.turn = turn;
    try {
      const { failed, ...said } = await new Driver(this, turn).run(command);
      return { ok: failed !== true, ...said };
    } catch (err) {
      const text = err instanceof StepError ? err.message : `The page changed while this ran${err instanceof Moved ? '' : ', or the phone failed'}. Take a snapshot to see where it is.`;
      return { ok: false, text };
    } finally {
      this.turn = null;
      this.show({ prompt: null, step: '' });
    }
  }

  interrupt(why: string): void {
    this.turn?.stop(new StepError(why));
    this.answer?.(null);
    for (const tab of this.tabs) tab.drop(new Moved());
  }

  takeOver(): void {
    this.interrupt(`${TAKEN} The step that was running may have been done in part.`);
    for (const tab of this.tabs) tab.fresh = true;
    this.shots.clear();
    this.show({ control: 'person', prompt: null });
  }

  visit(text: string): void {
    if (text.trim() === '') return;
    if (this.view.control !== 'person') this.takeOver();
    const url = addressOf(text);
    const tab = this.active ?? this.add();
    if (mayLoad(url, true)) tab.load(url).catch(() => undefined);
    else this.failed(tab.id, url, 'only public web pages open here');
  }

  newTab(): void {
    if (this.tabs.length >= TABS_MAX) return;
    if (this.view.control !== 'person') this.takeOver();
    this.add();
  }

  giveBack(): void {
    for (const tab of this.tabs) tab.notes = ['The person had control and gave it back.'];
    this.show({ control: 'agent' });
  }

  async ask(prompt: Prompt): Promise<SiteChoice> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const choice = await new Promise<SiteChoice | null>((resolve) => {
      this.answer = resolve;
      timer = setTimeout(() => { resolve(null); }, ANSWER_MS);
      this.show({ prompt });
    });
    clearTimeout(timer);
    this.answer = null;
    this.show({ prompt: null });
    if (choice === null) throw new StepError('The person did not answer the question on the phone in 2 minutes. Ask them in the chat to look at the phone browser, then try again.');
    return choice;
  }

  choose(choice: SiteChoice): void {
    this.answer?.(choice);
  }

  add(): Tab {
    if (this.tabs.length >= TABS_MAX) throw new StepError(`${String(TABS_MAX)} tabs are open, which is the most. Close one with close and its tab, or open the page in the current tab.`);
    const tab = new Tab(`t${String(++this.lastTab)}`, { inject: this.io.inject, open: (host) => this.sites.open(host), changed: () => { this.show(); } }, this.refs);
    this.tabs = [...this.tabs, tab];
    this.active = tab;
    this.show();
    return tab;
  }

  switchTo(id: string): Tab | null {
    const tab = this.tabs.find((one) => one.id === id) ?? null;
    if (tab === null) return null;
    this.active = tab;
    if (tab.asleep && tab.url !== '') tab.load(tab.url).catch(() => undefined);
    this.show();
    return tab;
  }

  reload(id: string): void {
    this.on(id, (tab) => { tab.load(tab.url === '' ? tab.visit.url : tab.url).catch(() => undefined); });
  }

  close(id: string): boolean {
    const tab = this.tabs.find((one) => one.id === id);
    if (tab === undefined) return false;
    tab.url = '';
    tab.drop(new StepError(`Tab ${id} was closed. Use tabs to see what is open.`));
    this.tabs = this.tabs.filter((one) => one !== tab);
    if (this.active === tab) this.active = this.tabs.at(-1) ?? null;
    this.show();
    return true;
  }

  rest(): void {
    for (const tab of this.tabs) if (tab !== this.active && tab.url !== '') tab.asleep = true;
    this.show();
  }

  private on(id: string, work: (tab: Tab) => void): void {
    const tab = this.tabs.find((one) => one.id === id);
    if (tab === undefined) return;
    work(tab);
    this.show();
  }

  mayLoad(id: string, url: string, top: boolean): boolean {
    const fine = mayLoad(url, top);
    if (!fine) this.on(id, (tab) => { tab.note(`The phone blocked a link to ${shortUrl(url)}: only public web pages open here.`); });
    return fine;
  }

  started(id: string, { url, loading, canGoBack, canGoForward }: Nav): void {
    this.on(id, (tab) => {
      Object.assign(tab, { canGoBack, canGoForward });
      if (mayLoad(url, true)) { tab.started(url, loading); return; }
      tab.note(`The phone closed ${shortUrl(url)}: only public web pages open here.`);
      tab.visit = { url: 'about:blank', count: tab.visit.count + 1 };
      tab.started('about:blank', false);
    });
  }

  ended(id: string, { url, title, canGoBack, canGoForward }: Nav): void {
    this.on(id, (tab) => {
      Object.assign(tab, { canGoBack, canGoForward });
      if (mayLoad(url, true)) tab.ended(url, title);
    });
  }

  progress(id: string, share: number): void {
    this.on(id, (tab) => { tab.progress = share; });
  }

  failed(id: string, url: string, why: string): void {
    this.on(id, (tab) => { tab.failed(url, why); });
  }

  refused(id: string, status: number): void {
    this.on(id, (tab) => { tab.note(`The site answered with status ${String(status)}.`); });
  }

  blocked(id: string): void {
    this.on(id, (tab) => { tab.note('The phone blocked a download: files cannot be saved from here.'); });
  }

  message(id: string, data: string, from: string): void {
    this.tabs.find((one) => one.id === id)?.message(data, from);
  }

  popup(id: string, url: string): void {
    this.on(id, (tab) => {
      const asked = this.view.control === 'person' || Date.now() - this.actedAt < POPUP_MS;
      if (!asked || hostOf(url) === '') { tab.note(`The phone blocked a new tab to ${shortUrl(url)}.`); return; }
      if (this.tabs.length >= TABS_MAX) { tab.note(`The page wanted a new tab for ${shortUrl(url)}, but ${String(TABS_MAX)} tabs are open. Close one, or open that address.`); return; }
      const next = this.add();
      next.note(`${id} opened this page in a new tab.`);
      next.load(url).catch(() => undefined);
    });
  }

  crashed(id: string): void {
    this.on(id, (tab) => {
      tab.failed(tab.url, 'the phone ran out of memory for it, so open it again');
      tab.asleep = true;
    });
  }
}
