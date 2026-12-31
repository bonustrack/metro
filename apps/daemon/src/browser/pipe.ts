import type { ChildProcessWithoutNullStreams } from 'node:child_process';
import { isRecord } from '@metro-labs/core/is-record';

interface Pending {
  done: (result: Record<string, unknown> | null) => void;
}

interface Hooks {
  event: (method: string, params: Record<string, unknown>) => void;
  ended: () => void;
}

const MESSAGE_MAX = 16 * 1024 * 1024;
const TIMEOUT_MS = 15_000;
export const VIEWPORT = { width: 1280, height: 800 };

export class Pipe {
  private readonly pending = new Map<number, Pending>();
  private serial = 0;
  private closed = false;
  private partial = '';
  private session: string | null = null;

  constructor(private readonly child: ChildProcessWithoutNullStreams, private readonly hooks: Hooks) {
    child.on('error', this.end);
    child.on('exit', this.end);
    child.stdin.on('error', this.end);
    child.stdout.on('error', this.end);
    child.stdout.on('end', this.end);
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (data: string) => {
      try {
        const parts = (this.partial + data).split('\0');
        this.partial = parts.pop() ?? '';
        if (this.partial.length > MESSAGE_MAX) this.end();
        for (const part of parts) if (!this.closed) this.receive(JSON.parse(part));
      } catch {
        this.end();
      }
    });
  }

  private readonly end = (): void => {
    if (this.closed) return;
    this.closed = true;
    for (const task of this.pending.values()) task.done(null);
    this.hooks.ended();
  };

  private receive(message: unknown): void {
    if (!isRecord(message)) return;
    if (typeof message.id === 'number') {
      this.pending.get(message.id)?.done(isRecord(message.result) ? message.result : null);
      return;
    }
    if (typeof message.method !== 'string' || !isRecord(message.params)) return;
    if (message.sessionId === this.session || message.sessionId === undefined) this.hooks.event(message.method, message.params);
  }

  readonly send = (method: string, params: Record<string, unknown> = {}): Promise<Record<string, unknown>> => {
    const id = ++this.serial;
    const sessionId = method.startsWith('Target.') || method.startsWith('Browser.') ? undefined : this.session;
    return new Promise((resolve, reject) => {
      if (this.closed || this.pending.size >= 256) throw new Error('Browser unavailable');
      const timer = setTimeout(() => { this.end(); }, TIMEOUT_MS);
      this.pending.set(id, { done: (result) => {
        clearTimeout(timer);
        this.pending.delete(id);
        if (result === null) reject(new Error('Browser command failed'));
        else resolve(result);
      } });
      this.child.stdin.write(`${JSON.stringify({ id, method, params, sessionId })}\0`);
    });
  };

  async attach(): Promise<string> {
    const { targetInfos } = await this.send('Target.getTargets');
    const page: unknown = Array.isArray(targetInfos) ? targetInfos.find((target: unknown) => isRecord(target) && target.type === 'page') : null;
    if (!isRecord(page) || typeof page.targetId !== 'string') throw new Error('No initial page');
    const { sessionId } = await this.send('Target.attachToTarget', { targetId: page.targetId, flatten: true });
    if (typeof sessionId !== 'string') throw new Error('No session');
    this.session = sessionId;
    await this.send('Browser.setDownloadBehavior', { behavior: 'deny' });
    await this.send('Page.enable');
    await this.send('Page.setInterceptFileChooserDialog', { enabled: true });
    await this.send('Emulation.setDeviceMetricsOverride', { ...VIEWPORT, deviceScaleFactor: 1, mobile: false });
    await this.send('Fetch.enable', { patterns: [{ resourceType: 'Document', requestStage: 'Request' }] });
    return page.targetId;
  }
}
