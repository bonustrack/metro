import { isRecord } from '@metro-labs/core/is-record';
import { changeMark, existsSync, readFileSync } from '../agent-user/agent-fs.js';

export class LedgerWatch {
  private sentText = '';
  private main: string | null = null;
  private seen: string | null = null;

  constructor(private readonly path: () => string) {}

  mainSession(): string | null {
    return this.main;
  }

  async sync(send: (ledger: Record<string, unknown>) => Promise<void>): Promise<boolean> {
    const path = this.path();
    const mark = changeMark(path);
    if (mark !== null && mark === this.seen) return false;
    const sent = await this.read(path, send);
    this.seen = mark;
    return sent;
  }

  private async read(path: string, send: (ledger: Record<string, unknown>) => Promise<void>): Promise<boolean> {
    const text = existsSync(path) ? readFileSync(path, 'utf8') : '';
    if (text === '' || text === this.sentText) return false;
    let value: unknown;
    try {
      value = JSON.parse(text);
    } catch {
      return false;
    }
    if (!isRecord(value)) return false;
    this.main = typeof value.sessionId === 'string' ? value.sessionId : null;
    await send(value);
    this.sentText = text;
    return true;
  }
}
