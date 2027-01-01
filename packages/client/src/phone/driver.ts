import { PHONE_TEXT_MAX, type PhoneCommand, type PhoneStep, type PhoneTarget } from '@metro-labs/core/phone-browser';
import { webPage } from '@metro-labs/core/public-host';
import type { DrivenPhone, PhoneCursor, Prompt } from './driven.js';
import { consequence } from './guard.js';
import type { PageBox, PageCalls, PagePlace, PageSpot } from './page/calls.js';
import { shortUrl } from './rules.js';
import { checked, EDGE_MAX, maskOf, pointIn, regionIn, sameBoxes, shareOf, WHOLE, type CaptureAsk } from './shots.js';
import type { SiteChoice, SiteNeed } from './sites.js';
import type { Tab } from './tab.js';
import { Moved, StepError, type Turn } from './turn.js';

type Action = PhoneStep['action'];
type StepOf<A extends Action> = Extract<PhoneStep, { action: A }>;
type Steps = { [A in Action]: (step: StepOf<A>) => Promise<Said> };

export interface Said {
  text: string;
  image?: string | undefined;
  failed?: boolean;
  end?: boolean;
}

const TAP_IDLE = 1000;
const FILL_IDLE = 400;
const HOLD_MS = 650;
const WAIT_MS = 10_000;
const DRAG_POINTS = 14;
const MOVES_MAX = 30;

const pause = (ms: number): Promise<void> => new Promise((resolve) => { setTimeout(resolve, ms); });
const messageOf = (err: unknown): string => {
  if (err instanceof StepError) return err.message;
  if (err instanceof Moved) return 'The page changed while this ran. Take a snapshot to see where it is.';
  throw err;
};

export class Driver {
  private brief = false;
  private at: Tab | null = null;

  constructor(private readonly phone: DrivenPhone, private readonly turn: Turn) {}

  private get tab(): Tab {
    if (this.at === null) throw new StepError('No page is open in the phone browser. Use open with a URL.');
    return this.at;
  }

  private call<K extends keyof PageCalls>(method: K, args: PageCalls[K]['args'], ms?: number): Promise<PageCalls[K]['result']> {
    return this.turn.until(() => this.tab.call(method, args, ms));
  }

  private ask(prompt: Prompt): Promise<SiteChoice> {
    return this.turn.until(() => this.phone.ask(prompt));
  }

  private async allow(host: string, need: SiteNeed): Promise<void> {
    if (host === '') throw new StepError('No web page is open in this tab. Use open with a URL.');
    if (this.phone.sites.allows(host, need)) return;
    this.phone.sites.decide(host, await this.ask({ kind: 'site', host }));
    this.phone.sites.allows(host, need);
  }

  private async site(need: SiteNeed): Promise<void> {
    let host = '';
    while (host !== this.tab.host || host === '') {
      host = this.tab.host;
      await this.allow(host, need);
    }
  }

  private async settle(idle: number): Promise<void> {
    for (let i = 0; i < MOVES_MAX; i += 1) {
      const { tab } = this;
      await this.turn.until(() => tab.ready);
      if (tab.error !== '' || tab.host === '') return;
      try {
        await this.call('settle', { idle }, 16_000);
        if (this.phone.active === tab) return;
        this.at = this.phone.active;
      } catch (err) {
        if (!(err instanceof Moved)) throw err;
        await this.turn.until(() => pause(200));
      }
    }
  }

  private place(): string {
    const { tab, phone: { tabs } } = this;
    const about = tab.error !== '' ? [tab.error] : tab.loading ? ['The page is still loading.'] : [];
    return [`Tab ${tab.id}${tabs.length > 1 ? ` (${String(tabs.length)} open)` : ''}: ${tab.title || 'no title'} | ${shortUrl(tab.url)}`, ...tab.notes.splice(0), ...about].join('\n');
  }

  private async report(head: string, how: 'page' | 'changes' = 'changes'): Promise<Said> {
    if (this.brief && this.tab.error === '') return { text: head };
    try {
      if (this.tab.error !== '' || this.tab.host === '') return { text: `${head}\n${this.place()}`, failed: true };
      await this.site('read');
      const { tab } = this;
      const body = await this.call(tab.fresh ? 'page' : how, {});
      tab.fresh = false;
      return { text: `${head}\n${this.place()}\n${body}` };
    } catch (err) {
      throw new StepError(`${head} ${messageOf(err)}`);
    }
  }

  private async look(work: () => Promise<string>): Promise<Said> {
    await this.site('read');
    const body = await work();
    return { text: `${this.place()}\n${body}` };
  }

  private spotAt({ shot, x, y }: { shot: string; x: number; y: number }): Promise<PageSpot> {
    const { page, ...rest } = this.phone.shots.get(shot, this.tab.id);
    return this.call('targetAt', { ...pointIn({ page, ...rest }, x, y), shot: page });
  }

  private spot(target: PhoneTarget): Promise<PageSpot> {
    return 'ref' in target ? this.call('target', { ref: target.ref }) : this.spotAt(target);
  }

  private async approved(find: () => Promise<PageSpot>): Promise<PageSpot> {
    await this.site('act');
    const spot = await find();
    const what = consequence(spot);
    this.phone.acts();
    if (what === null) return spot;
    const { host } = this.tab;
    const choice = await this.ask({ kind: 'confirm', host, what });
    if (choice !== 'once') throw new StepError(`The person said no to "${what}" on ${host}. Nothing was done. Ask them in the chat what they want.`);
    await this.site('act');
    const again = await find();
    this.phone.acts();
    if (this.tab.host !== host || again.name !== spot.name || consequence(again) !== what) throw new StepError('The page changed while the person was deciding, so nothing was done. Take a snapshot.');
    return again;
  }

  private async leaving(work: Promise<unknown>): Promise<boolean> {
    try {
      return await work !== false;
    } catch (err) {
      if (err instanceof Moved) return true;
      throw err;
    }
  }

  private async point(kind: PhoneCursor['kind'], { atX, atY }: PagePlace): Promise<void> {
    await this.turn.until(() => this.phone.point({ kind, x: atX, y: atY }));
  }

  private async press(spot: PageSpot, path: { x: number; y: number }[], holdMs: number, scripted: () => Promise<unknown>): Promise<void> {
    const { tab } = this;
    if ([spot.atX, spot.atY].some((share) => share < 0 || share > 1)) throw new StepError(`${spot.name} is outside the visible page. Scroll to it first.`);
    await this.point('click', spot);
    const touched = !spot.script && await this.turn.until(() => this.phone.io.touch(tab.id, path, holdMs));
    if (touched && (spot.frame || await this.leaving(this.call('landed', {})))) return;
    if (spot.frame) throw new StepError('That is in a frame from another page, and this phone cannot tap there. Ask the person to tap Take over and do it.');
    await this.leaving(scripted());
  }

  private async tap(target: PhoneTarget, holdMs: number): Promise<Said> {
    this.phone.say(holdMs > 0 ? 'Long press' : 'Tapping');
    const spot = await this.approved(() => this.spot(target));
    const { x, y } = spot;
    if (spot.label !== '') this.phone.say(`${holdMs > 0 ? 'Long press on' : 'Tapping'} ${spot.label.slice(0, 40)}`);
    await this.press(spot, [{ x: spot.atX, y: spot.atY }], holdMs, () => this.call('click', { x, y, hold: holdMs }));
    await this.settle(TAP_IDLE);
    return this.report(`${holdMs > 0 ? 'Long-pressed' : 'Clicked'} ${spot.name}.`);
  }

  private async drag({ shot, x, y, toX, toY }: StepOf<'drag'>): Promise<Said> {
    this.phone.say('Dragging');
    const taken = this.phone.shots.get(shot, this.tab.id);
    const to = pointIn(taken, toX, toY);
    const spot = await this.approved(() => this.spotAt({ shot, x, y }));
    const { view } = taken.page;
    const from = { x: spot.x, y: spot.y };
    const path = Array.from({ length: DRAG_POINTS }, (_, i) => i / (DRAG_POINTS - 1)).map((part) => ({
      x: (from.x + (to.x - from.x) * part - view.left) / view.width, y: (from.y + (to.y - from.y) * part - view.top) / view.height,
    }));
    await this.press({ ...spot, script: false }, path, 0, () => this.call('drag', { ...from, toX: to.x, toY: to.y }));
    await this.settle(TAP_IDLE);
    return this.report(`Dragged from ${spot.name}.`);
  }

  private async fill(ref: string, work: () => Promise<string>): Promise<Said> {
    await this.site('act');
    await this.point('move', await this.call('place', { ref }));
    this.phone.acts();
    const said = await work();
    await this.settle(FILL_IDLE);
    return this.report(said);
  }

  private async go(how: 'back' | 'forward'): Promise<Said> {
    const { tab } = this;
    if (!(how === 'back' ? tab.canGoBack : tab.canGoForward)) throw new StepError(`This tab has no page to go ${how} to.`);
    this.phone.say(how === 'back' ? 'Going back' : 'Going forward');
    await this.call('mark', {}, 1500).catch(() => undefined);
    this.turn.check();
    this.phone.io.go(tab.id, how);
    await this.settle(TAP_IDLE);
    return this.report(`Went ${how}.`);
  }

  private async open({ url, newTab }: StepOf<'open'>): Promise<Said> {
    const page = webPage(url);
    if (page === null) throw new StepError('Only public http and https pages open here, with no password or port in the address.');
    this.phone.say(`Opening ${page.hostname}`);
    await this.allow(page.hostname, 'read');
    const tab = newTab === true || this.at === null ? this.phone.add() : this.at;
    this.at = tab;
    tab.notes = [];
    await this.turn.until(() => tab.load(url));
    await this.settle(FILL_IDLE);
    return this.report(`Opened ${shortUrl(url)}.`, 'page');
  }

  private async waitFor(text: string): Promise<Said> {
    const until = Date.now() + WAIT_MS;
    let found = false;
    while (!found && Date.now() < until) {
      const left = until - Date.now();
      try {
        found = await this.call('wait', { text, ms: left }, left + 3000);
      } catch (err) {
        if (!(err instanceof Moved)) throw err;
        await this.turn.until(() => pause(200));
      }
    }
    const said = await this.report(found ? 'The text is on the page.' : 'That text did not appear in 10 seconds. Look at what the page shows now.');
    return found ? said : { ...said, failed: true };
  }

  private async shoot(region: PageBox, marks: boolean): Promise<Said> {
    const { tab } = this;
    const { host } = tab;
    for (let i = 0; i < 2; i += 1) {
      const before = await this.call('measure', { marks });
      const { view } = before;
      const ask: CaptureAsk = { region, masks: before.secrets.map((box) => maskOf(box, view)), marks: before.marks.map((mark) => ({ ref: mark.ref, ...shareOf(mark, view) })), maxEdge: EDGE_MAX, drawn: before.drawn };
      const picture = await this.turn.until(() => this.phone.io.capture(tab.id, ask));
      if (picture === null) throw new StepError('The phone could not take the picture. Use snapshot, or ask the person to tap the phone browser’s bar so the page is in full view, then try again.');
      const after = await this.call('measure', { marks: false });
      if (after.doc !== before.doc || tab.host !== host) throw new Moved();
      if (!sameBoxes(after.secrets, before.secrets) || !sameBoxes([{ ...after.view, x: after.view.left, y: after.view.top }], [{ ...view, x: view.left, y: view.top }])) continue;
      const { image, width, height } = checked(picture, region === WHOLE && before.content);
      const shot = this.phone.shots.add({ tab: tab.id, page: { doc: before.doc, time: before.time, view }, region, width, height });
      const covered = before.secrets.length > 0 ? '\nPassword, code, card and payment fields are covered in the picture.' : '';
      const list = before.marks.map(({ text }) => `\n${text}`).join('');
      return { image, text: `Screenshot ${shot.id}, ${String(width)} by ${String(height)} pixels. To act on a point, give shot ${shot.id} and x, y in these pixels.${covered}\n${this.place()}${list}` };
    }
    throw new StepError('The page kept moving while the phone took the picture, so it was not sent. Wait a moment and try again.');
  }

  private readonly steps: Steps = {
    open: (step) => this.open(step),
    tabs: () => Promise.resolve({ text: this.list() }),
    switch: async ({ tab }) => {
      if (this.phone.switchTo(tab) === null) throw new StepError(`There is no tab ${tab}.\n${this.list()}`);
      this.at = this.phone.active;
      await this.settle(FILL_IDLE);
      return this.report(`Switched to ${tab}.`, 'page');
    },
    close: ({ tab }) => {
      if (tab === undefined) return Promise.resolve({ text: 'The phone browser is closed.', end: true });
      if (!this.phone.close(tab)) throw new StepError(`There is no tab ${tab}.\n${this.list()}`);
      return Promise.resolve({ text: `Closed ${tab}.\n${this.list()}` });
    },
    snapshot: ({ interactive, ref }) => {
      this.phone.say('Reading the page');
      if (interactive === true || ref !== undefined) return this.look(() => this.call('part', { interactive: interactive === true, ...(ref === undefined ? {} : { ref }) }));
      return this.look(async () => { const text = await this.call('page', {}); this.tab.fresh = false; return text; });
    },
    read: () => { this.phone.say('Reading the page'); return this.look(() => this.call('read', {})); },
    find: ({ text }) => { this.phone.say('Looking for something'); return this.look(() => this.call('find', { text })); },
    screenshot: async ({ marks }) => { this.phone.say('Taking a picture'); await this.site('read'); return this.shoot(WHOLE, marks === true); },
    zoom: async ({ shot, ...box }) => {
      this.phone.say('Looking closer');
      await this.site('read');
      const taken = this.phone.shots.get(shot, this.tab.id);
      await this.call('still', { shot: taken.page });
      return this.shoot(regionIn(taken, box), false);
    },
    click: (step) => this.tap(step, 0),
    press: (step) => this.tap(step, HOLD_MS),
    drag: (step) => this.drag(step),
    type: ({ ref, text, clear }) => { this.phone.say('Typing'); return this.fill(ref, () => this.call('type', { ref, text, clear: clear === true })); },
    set: ({ ref, value }) => { this.phone.say('Filling in the form'); return this.fill(ref, () => this.call('set', { ref, value })); },
    key: async ({ key }) => {
      this.phone.say(`Pressing ${key}`);
      await this.site('act');
      if (key === 'Enter') await this.approved(() => this.call('enter', {}));
      const said = `Pressed ${key}.`;
      await this.leaving(this.call('key', { key }));
      await this.settle(TAP_IDLE);
      return this.report(said);
    },
    scroll: async (step) => {
      this.phone.say('Scrolling');
      await this.site('read');
      const said = await ('ref' in step ? this.call('reveal', { ref: step.ref }) : this.call('scroll', { direction: step.direction, ...(step.pixels === undefined ? {} : { pixels: step.pixels }) }));
      await this.settle(FILL_IDLE);
      return this.report(said);
    },
    back: () => this.go('back'),
    forward: () => this.go('forward'),
    wait: async (step) => {
      this.phone.say('Waiting for the page');
      await this.site('read');
      if ('text' in step) return this.waitFor(step.text);
      await this.turn.until(() => pause(step.ms));
      return this.report(`Waited ${String(step.ms)} ms.`);
    },
  };

  private list(): string {
    const { tabs, active } = this.phone;
    if (tabs.length === 0) return 'No tab is open.';
    const seen = (tab: Tab): string => (this.phone.sites.open(tab.host) ? `${tab.title || 'no title'} | ${shortUrl(tab.url)}` : `${tab.host || 'empty'} (not allowed yet)`);
    return tabs.map((tab) => `${tab.id}${tab === active ? ' (active)' : ''}: ${seen(tab)}`).join('\n');
  }

  private step<A extends Action>(action: A, step: StepOf<A>): Promise<Said> {
    this.at = this.phone.active;
    return this.steps[action](step);
  }

  async run(command: PhoneCommand): Promise<Said> {
    const said = command.action === 'batch' ? await this.batch(command.steps) : await this.step(command.action, command);
    return { ...said, text: said.text.slice(0, PHONE_TEXT_MAX) };
  }

  private async after(head: string): Promise<Said> {
    this.brief = false;
    try {
      return { text: (await this.report(head)).text, failed: true };
    } catch (err) {
      return { text: messageOf(err), failed: true };
    }
  }

  private async moved(host: string | undefined, said: Said): Promise<Said> {
    return this.phone.active?.host === host ? said : this.after(`${said.text}\nThe batch stopped there: the page is now on another site.`);
  }

  private async one(step: PhoneStep, i: number, last: boolean): Promise<Said> {
    const host = this.phone.active?.host;
    this.brief = !last;
    try {
      const said = await this.step(step.action, step);
      const numbered = { ...said, text: `${String(i + 1)}. ${said.text}` };
      return last || said.failed === true || ['open', 'switch', 'close'].includes(step.action) ? numbered : await this.moved(host, numbered);
    } catch (err) {
      const text = `${String(i + 1)}. ${step.action} failed: ${messageOf(err)}`;
      return this.phone.sites.open(this.phone.active?.host ?? '') ? this.after(`${text}\nThe page now:`) : { text, failed: true };
    }
  }

  private async batch(steps: PhoneStep[]): Promise<Said> {
    const done: Said[] = [];
    let said: Said = { text: '' };
    for (const [i, step] of steps.entries()) {
      said = await this.one(step, i, i + 1 === steps.length);
      done.push(said);
      if (said.failed === true || said.end === true) break;
    }
    const left = steps.slice(done.length).map(({ action }) => action);
    if (left.length > 0) done.push({ text: `Not run: ${left.join(', ')}.` });
    const image = done.map((one) => one.image).filter(Boolean).at(-1);
    const lost = said.failed === true && image !== undefined;
    if (lost) done.push({ text: 'The picture was left out because the batch did not finish. Take it again if you need it.' });
    return { ...said, text: done.map(({ text }) => text).join('\n'), image: lost ? undefined : image };
  }
}
