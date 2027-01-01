import { spawn, spawnSync, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { isRecord } from '@metro-labs/core/is-record';

const FIND = `[ -r "$HOME/.local/bin/headless-chromium-env" ] && . "$HOME/.local/bin/headless-chromium-env" >/dev/null
for bin in "$HEADLESS_CHROMIUM" /usr/bin/chromium /usr/bin/chromium-browser /usr/bin/google-chrome; do [ -x "$bin" ] && break; done
[ -x "$bin" ] || exit 127`;
export const hasChromium = spawnSync('bash', ['-c', FIND]).status === 0;

type Data = Record<string, unknown>;
export type Listener = (method: string, params: Data) => void;

export interface Page {
  id: string;
  send: (method: string, params?: Data) => Promise<Data>;
  run: (code: string) => Promise<unknown>;
  on: (listener: Listener) => void;
}

export class Chromium {
  private readonly child: ChildProcessWithoutNullStreams;
  private readonly waiting = new Map<number, (result: Data) => void>();
  private readonly listeners = new Map<string, Listener[]>();
  private serial = 0;
  private partial = '';

  constructor(port: number) {
    const flags = ['--headless', '--no-sandbox', '--remote-debugging-pipe', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage', '--renderer-process-limit=2',
      '--disable-features=IsolateOrigins,site-per-process,HttpsUpgrades,HttpsFirstBalancedModeAutoEnable', `--host-resolver-rules=MAP * 127.0.0.1:${String(port)}`, 'about:blank'];
    this.child = spawn('bash', ['-c', `${FIND}\nexec "$bin" "$@" 3<&0 4>&1 </dev/null >/dev/null 2>&1`, 'metro', ...flags]);
    this.child.stdout.setEncoding('utf8').on('data', (data: string) => {
      const parts = (this.partial + data).split('\0');
      this.partial = parts.pop() ?? '';
      for (const part of parts) this.receive(JSON.parse(part));
    });
  }

  private receive(message: unknown): void {
    if (!isRecord(message)) return;
    if (typeof message.id === 'number') {
      this.waiting.get(message.id)?.(message);
      this.waiting.delete(message.id);
    } else if (typeof message.method === 'string' && isRecord(message.params)) {
      const [method, params] = [message.method, message.params];
      this.listeners.get(String(message.sessionId))?.forEach((listener) => { listener(method, params); });
    }
  }

  async send(method: string, params: Data = {}, sessionId?: string): Promise<Data> {
    const id = ++this.serial;
    const message = await new Promise<Data>((resolve) => {
      this.waiting.set(id, resolve);
      this.child.stdin.write(`${JSON.stringify({ id, method, params, sessionId })}\0`);
    });
    if (message.error !== undefined) throw new Error(`${method}: ${JSON.stringify(message.error)}`);
    return isRecord(message.result) ? message.result : {};
  }

  async page(): Promise<Page> {
    const { targetId } = await this.send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await this.send('Target.attachToTarget', { targetId, flatten: true });
    const session = String(sessionId);
    const send = (method: string, params: Data = {}): Promise<Data> => this.send(method, params, session);
    await send('Page.enable');
    await send('Runtime.enable');
    await send('Emulation.setDeviceMetricsOverride', { width: 400, height: 780, deviceScaleFactor: 2, mobile: true });
    await send('Emulation.setTouchEmulationEnabled', { enabled: true });
    return {
      id: String(targetId), send,
      on: (listener) => { this.listeners.set(session, [...this.listeners.get(session) ?? [], listener]); },
      run: async (expression) => {
        const { result, exceptionDetails } = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
        if (exceptionDetails !== undefined) throw new Error(JSON.stringify(exceptionDetails));
        return isRecord(result) ? result.value : undefined;
      },
    };
  }

  stop(): void {
    this.child.stdin.end();
    this.child.kill('SIGKILL');
  }
}
