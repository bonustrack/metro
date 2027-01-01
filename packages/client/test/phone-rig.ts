import { isRecord } from '@metro-labs/core/is-record';
import type { PhoneCursor, Prompt } from '../src/phone/driven.js';
import { Phone, type Nav } from '../src/phone/phone.js';
import type { CaptureAsk } from '../src/phone/shots.js';
import { Sites, type SiteChoice } from '../src/phone/sites.js';
import type { Chromium, Page } from './chromium.js';

const SIZE = { width: 400, height: 780 };
const BRIDGE = 'window.ReactNativeWebView = { postMessage: (text) => metroPost(text) }';

export class PhoneRig {
  readonly phone: Phone;
  readonly asked: CaptureAsk[] = [];
  readonly prompts: Prompt[] = [];
  readonly cursors: PhoneCursor[] = [];
  choose: (prompt: Prompt) => SiteChoice | null = () => 'once';
  touches = true;
  blank = false;
  late = 0;
  stored = '[]';
  private readonly pages = new Map<string, Promise<Page>>();
  private readonly visits = new Map<string, number>();

  constructor(private readonly chromium: Chromium) {
    this.phone = new Phone({
      inject: (tab, code) => { this.on(tab, (page) => page.send('Runtime.evaluate', { expression: code })); },
      go: (tab, how) => { this.on(tab, (page) => this.travel(page, how)); },
      capture: async (tab, ask) => {
        this.asked.push(ask);
        const page = await this.pages.get(tab);
        const { x, y, width, height } = ask.region;
        const clip = { x: x * SIZE.width, y: y * SIZE.height, width: width * SIZE.width, height: height * SIZE.height };
        const scale = Math.min(2, ask.maxEdge / Math.max(clip.width, clip.height));
        const shot = await page?.send('Page.captureScreenshot', { format: 'jpeg', quality: 70, clip: { ...clip, scale } });
        return shot === undefined ? null : { image: String(shot.data), width: Math.round(clip.width * scale), height: Math.round(clip.height * scale), blank: this.blank };
      },
      arrive: () => { this.cursors.push(this.phone.view.cursor); return Promise.resolve(); },
      touch: async (tab, path, holdMs) => {
        const page = await this.pages.get(tab);
        if (!this.touches || page === undefined) return false;
        const at = path.map(({ x, y }) => [{ x: x * SIZE.width, y: y * SIZE.height }]);
        await page.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: at[0] });
        for (const touchPoints of at.slice(1)) await page.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints });
        await Bun.sleep(Math.max(40, holdMs));
        Bun.sleep(this.late).then(() => page.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })).catch(() => undefined);
        await Bun.sleep(20);
        return true;
      },
    }, new Sites({ read: () => this.stored, write: (text) => { this.stored = text; } }));
    this.phone.subscribe(() => { this.render(); });
  }

  private on(tab: string, work: (page: Page) => Promise<unknown>): void {
    this.pages.get(tab)?.then(work).catch(() => undefined);
  }

  private async travel(page: Page, how: 'back' | 'forward'): Promise<void> {
    const { currentIndex, entries } = await page.send('Page.getNavigationHistory');
    const entry: unknown = Array.isArray(entries) ? entries[Number(currentIndex) + (how === 'back' ? -1 : 1)] : undefined;
    if (isRecord(entry)) await page.send('Page.navigateToHistoryEntry', { entryId: entry.id });
  }

  private render(): void {
    const { tabs, prompt } = this.phone.view;
    for (const { id, visit } of tabs) {
      if (!this.pages.has(id)) this.pages.set(id, this.open(id));
      if (visit.count === 0 || this.visits.get(id) === visit.count) continue;
      this.visits.set(id, visit.count);
      this.on(id, async (page) => {
        const { errorText } = await page.send('Page.navigate', { url: visit.url });
        if (typeof errorText === 'string') this.phone.failed(id, visit.url, errorText);
      });
    }
    if (prompt === null || this.prompts.at(-1) === prompt) return;
    this.prompts.push(prompt);
    const choice = this.choose(prompt);
    if (choice !== null) setTimeout(() => { this.phone.choose(choice); }, 5);
  }

  private async open(id: string): Promise<Page> {
    const page = await this.chromium.page();
    let main = '';
    let order: Promise<void> = Promise.resolve();
    const nav = (url: string, loading: boolean, say: (nav: Nav) => void): void => {
      order = order.then(async () => {
        const { currentIndex, entries } = await page.send('Page.getNavigationHistory').catch(() => ({ currentIndex: 1, entries: null }));
        const count = Array.isArray(entries) ? entries.length : 1;
        say({ url, title: '', loading, canGoBack: Number(currentIndex) > 0, canGoForward: Number(currentIndex) < count - 1 });
      }).catch(() => undefined);
    };
    page.on((method, params) => {
      if (method === 'Runtime.bindingCalled') this.phone.message(id, String(params.payload), this.phone.tabs.find((tab) => tab.id === id)?.url ?? '');
      else if (method === 'Page.frameNavigated' && isRecord(params.frame) && params.frame.parentId === undefined) {
        main = String(params.frame.url);
        nav(main, true, (now) => { this.phone.started(id, now); });
        if (params.type === 'BackForwardCacheRestore') nav(main, false, (now) => { this.phone.ended(id, now); });
      } else if (method === 'Page.navigatedWithinDocument') {
        main = String(params.url);
        nav(main, false, (now) => { this.phone.started(id, now); });
      } else if (method === 'Page.loadEventFired') nav(main, false, (now) => { this.phone.ended(id, now); });
      else if (method === 'Page.windowOpen') this.phone.popup(id, String(params.url));
    });
    await page.send('Runtime.addBinding', { name: 'metroPost' });
    await page.send('Page.addScriptToEvaluateOnNewDocument', { source: BRIDGE });
    return page;
  }

  async see(expression: string): Promise<unknown> {
    const page = await this.pages.get(this.phone.view.active);
    return page?.run(expression);
  }

  async send(method: string, params: Record<string, unknown> = {}): Promise<unknown> {
    const page = await this.pages.get(this.phone.view.active);
    return page?.send(method, params);
  }

  async close(): Promise<void> {
    for (const page of this.pages.values()) await this.chromium.send('Target.closeTarget', { targetId: (await page).id });
  }
}
