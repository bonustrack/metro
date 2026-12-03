import { clip, PART_TEXT_MAX } from '@metro-labs/core/chat';
import { isRecord } from '@metro-labs/core/is-record';

const NO_RESPONSE = 'No response requested.';

const holding = (text: string): boolean => text.trim() === '' || NO_RESPONSE.startsWith(text.trimStart());

const silent = (text: string): boolean => text.trim() === '' || text.trim() === NO_RESPONSE;

const deltaText = (delta: unknown): string | null =>
  isRecord(delta) && delta.type === 'text_delta' && typeof delta.text === 'string' && delta.text !== '' ? delta.text : null;

interface TextSink {
  add(text: string): number | null;
  grow(n: number, d: string): void;
}

export class ChatText {
  private readonly shown = new Map<number, number | null>();
  private readonly held = new Map<number, string>();

  constructor(private readonly sink: TextSink) {}

  restart(): void {
    this.flush();
    this.shown.clear();
  }

  start(index: number, text: string): void {
    this.held.set(index, '');
    this.take(index, text);
  }

  delta(index: number, delta: unknown): void {
    const text = deltaText(delta);
    if (text !== null) this.take(index, text);
  }

  stop(index: number): void {
    const held = this.held.get(index);
    if (held === undefined) return;
    this.held.delete(index);
    if (!silent(held)) this.shown.set(index, this.sink.add(clip(held, PART_TEXT_MAX)));
  }

  flush(): void {
    for (const index of [...this.held.keys()]) this.stop(index);
  }

  whole(text: string): void {
    if (!silent(text)) this.sink.add(clip(text, PART_TEXT_MAX));
  }

  private take(index: number, text: string): void {
    const held = this.held.get(index);
    if (held === undefined) {
      const n = this.shown.get(index);
      if (n !== undefined && n !== null && text !== '') this.sink.grow(n, text);
      return;
    }
    const next = held + text;
    if (holding(next)) {
      this.held.set(index, next);
      return;
    }
    this.held.delete(index);
    this.shown.set(index, this.sink.add(clip(next, PART_TEXT_MAX)));
  }
}
