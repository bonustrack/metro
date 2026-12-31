import { isRecord } from '@metro-labs/core/is-record';
import type { BrowserCommand } from '@metro-labs/core/chat-tools';
import { webPage } from '@metro-labs/core/public-host';
import { ApiError } from '@metro-labs/http/api-error';
import { Cast } from './cast.js';
import { launch, unavailable } from './chromium.js';
import { control, type Page, type Reply } from './page.js';
import { Pipe } from './pipe.js';

export interface BrowserSession {
  run: (command: BrowserCommand) => Promise<Reply>;
  watch: Cast['watch'];
  stop: () => Promise<void>;
}

const pageTitle = (url: URL, value: unknown): string | null =>
  typeof value === 'string' && value && value !== url.hostname && value !== url.href ? value : null;

export class Tab {
  private target = '';
  private current: URL | null = null;
  private readonly page: Page;
  readonly cast: Cast;

  constructor(private readonly pipe: Pick<Pipe, 'attach' | 'send'>, private readonly ended: () => void) {
    this.cast = new Cast(pipe.send, ended);
    this.page = { send: pipe.send, refs: new Map(), point: (kind, at) => this.cast.point(kind, at), cursor: () => this.cast.cursor };
  }

  async start(): Promise<void> {
    this.target = await this.pipe.attach();
    await this.pipe.send('Target.setDiscoverTargets', { discover: true });
  }

  private targetChanged(info: unknown): void {
    if (!isRecord(info) || info.type !== 'page') return;
    if (info.targetId !== this.target) {
      this.pipe.send('Target.closeTarget', { targetId: info.targetId }).catch(this.ended);
      return;
    }
    const url = webPage(info.url);
    if (!url) return;
    const title = pageTitle(url, info.title);
    if (this.current?.href === url.href && !title) return;
    this.current = url;
    this.cast.location(url, title ?? url.hostname);
  }

  private loaded(): void {
    const url = this.current;
    if (!url) return;
    this.pipe.send('Target.getTargetInfo', { targetId: this.target }).then(({ targetInfo }) => {
      if (url !== this.current || !isRecord(targetInfo) || targetInfo.url !== url.href) return;
      this.targetChanged(targetInfo);
    }).catch(() => { if (url === this.current) this.cast.location(url, url.hostname); });
  }

  private document({ requestId, request }: Record<string, unknown>): void {
    const allowed = isRecord(request) && webPage(request.url) !== null;
    const call = allowed ? this.pipe.send('Fetch.continueRequest', { requestId }) : this.pipe.send('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' });
    call.catch(this.ended);
  }

  event(method: string, params: Record<string, unknown>): void {
    switch (method) {
      case 'Page.screencastFrame': this.cast.frame(params); break;
      case 'Fetch.requestPaused': this.document(params); break;
      case 'Page.javascriptDialogOpening': this.pipe.send('Page.handleJavaScriptDialog', { accept: false }).catch(this.ended); break;
      case 'Page.frameNavigated': this.navigated(params.frame); break;
      case 'Page.loadEventFired': this.loaded(); break;
      default: this.targetEvent(method, params);
    }
  }

  private targetEvent(method: string, params: Record<string, unknown>): void {
    switch (method) {
      case 'Target.targetCreated':
      case 'Target.targetInfoChanged': this.targetChanged(params.targetInfo); break;
      case 'Target.targetDestroyed':
      case 'Target.targetCrashed': if (params.targetId === this.target) this.ended(); break;
    }
  }

  private navigated(frame: unknown): void {
    if (!isRecord(frame) || frame.parentId !== undefined) return;
    this.page.refs.clear();
    this.current = webPage(frame.url);
    if (!this.current) this.ended();
    else this.cast.location(this.current, this.current.hostname);
  }

  async run(command: BrowserCommand): Promise<Reply> {
    try {
      return await control(this.page, command);
    } catch {
      const navigation = command.action === 'open' || command.action === 'navigate' || command.action === 'back';
      throw new ApiError(navigation ? 'Could not open that page. Only public HTTP and HTTPS pages are supported.' : 'Browser action failed. Take a new snapshot and check the target.', 409);
    }
  }
}

export async function startBrowser(ended: () => void): Promise<BrowserSession> {
  const chrome = await launch();
  const pipe = new Pipe(chrome.child, { ended, event: (method, params) => { tab.event(method, params); } });
  const tab = new Tab(pipe, ended);
  try {
    await tab.start();
  } catch {
    await chrome.stop();
    throw unavailable();
  }
  return {
    run: (command) => tab.run(command),
    watch: (socket) => { tab.cast.watch(socket); },
    stop: async () => {
      tab.cast.close();
      await chrome.stop();
    },
  };
}
