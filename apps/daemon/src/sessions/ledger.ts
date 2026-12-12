import { isRecord } from '@metro-labs/core/is-record';
import { existsSync, readFileSync } from '../agent-user/agent-fs.js';

export class LedgerWatch {
  private sentText = '';
  private main: string | null = null;

  constructor(private readonly path: () => string) {}

  mainSession(): string | null {
    return this.main;
  }

  async sync(send: (ledger: Record<string, unknown>) => Promise<void>): Promise<boolean> {
    const path = this.path();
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
