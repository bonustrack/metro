import type { Notice } from '../src/live/notices.ts';

export interface Who {
  sub: string;
  org?: string | null;
  role?: string;
  sid?: string;
  exp?: number;
  use?: string;
}

export async function until(done: () => boolean, ms = 3_000): Promise<void> {
  const end = Date.now() + ms;
  while (!done()) {
    if (Date.now() > end) throw new Error('timed out waiting');
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

export const quiet = (ms = 150): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

export class LiveReader {
  readonly notices: Notice[] = [];
  readonly comments: string[] = [];
  readonly raw: string[] = [];
  ended = false;
  private rest = '';

  constructor(
    readonly res: Response,
    private readonly control: AbortController,
  ) {
    this.pump().catch(() => {
      this.ended = true;
    });
  }

  close(): void {
    this.control.abort();
  }

  private take(block: string): void {
    for (const line of block.split('\n')) {
      if (line.startsWith(': ')) this.comments.push(line.slice(2));
      else if (line.startsWith('data: ')) this.notices.push(JSON.parse(line.slice(6)) as Notice);
    }
  }

  private async pump(): Promise<void> {
    const body = this.res.body;
    if (body === null || !this.res.ok) {
      this.ended = true;
      return;
    }
    const reader = body.getReader();
    const decoder = new TextDecoder();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      const text = decoder.decode(value, { stream: true });
      this.raw.push(text);
      this.rest += text;
      const blocks = this.rest.split('\n\n');
      this.rest = blocks.pop() ?? '';
      for (const block of blocks) this.take(block);
    }
    this.ended = true;
  }
}
