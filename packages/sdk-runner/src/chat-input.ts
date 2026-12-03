import type { SDKUserMessage } from '@anthropic-ai/claude-agent-sdk';

export class TurnInput implements AsyncIterable<SDKUserMessage> {
  private readonly queue: SDKUserMessage[];
  private wake: (() => void) | null = null;
  private closed = false;

  constructor(first: SDKUserMessage) {
    this.queue = [first];
  }

  push(message: SDKUserMessage): void {
    if (this.closed) return;
    this.queue.push(message);
    this.wake?.();
  }

  close(): void {
    this.closed = true;
    this.wake?.();
  }

  async *[Symbol.asyncIterator](): AsyncIterator<SDKUserMessage> {
    while (!this.closed) {
      const next = this.queue.shift();
      if (next !== undefined) {
        yield next;
        continue;
      }
      await new Promise<void>((resolve) => { this.wake = resolve; });
      this.wake = null;
    }
  }
}
