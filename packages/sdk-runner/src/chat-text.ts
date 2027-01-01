import { clip, PART_TEXT_MAX } from '@metro-labs/core/chat';
import { isPass, mayBePass } from '@metro-labs/core/chat-agents';
import { isRecord } from '@metro-labs/core/is-record';

interface TextKind {
  delta: string;
  field: string;
  quiet: string;
}

export const SAID: TextKind = { delta: 'text_delta', field: 'text', quiet: 'No response requested.' };

export const THOUGHT: TextKind = { delta: 'thinking_delta', field: 'thinking', quiet: 'This part of the response was interrupted before it finished.' };

interface TextSink {
  add(text: string): number | null;
  grow(n: number, d: string): void;
}

export class ChatText {
  private readonly shown = new Map<number, number | null>();
  private readonly held = new Map<number, string>();

  constructor(private readonly sink: TextSink, private readonly kind: TextKind = SAID, private readonly answers = false) {}

  restart(): void {
    this.flush();
    this.shown.clear();
  }

  start(index: number, text: string): void {
    this.held.set(index, '');
    this.take(index, text);
  }

  delta(index: number, delta: unknown): void {
    const text = this.deltaText(delta);
    if (text !== null) this.take(index, text);
  }

  stop(index: number): void {
    const held = this.held.get(index);
    if (held === undefined) return;
    this.held.delete(index);
    if (!this.silent(held)) this.shown.set(index, this.sink.add(clip(held, PART_TEXT_MAX)));
  }

  flush(): void {
    for (const index of [...this.held.keys()]) this.stop(index);
  }

  whole(text: string): void {
    if (!this.silent(text)) this.sink.add(clip(text, PART_TEXT_MAX));
  }

  private deltaText(delta: unknown): string | null {
    if (!isRecord(delta) || delta.type !== this.kind.delta) return null;
    const text = delta[this.kind.field];
    return typeof text === 'string' && text !== '' ? text : null;
  }

  private holding(text: string): boolean {
    return text.trim() === '' || this.kind.quiet.startsWith(text.trimStart()) || (this.answers && mayBePass(text));
  }

  private silent(text: string): boolean {
    return text.trim() === '' || text.trim() === this.kind.quiet || (this.answers && isPass(text));
  }

  private take(index: number, text: string): void {
    const held = this.held.get(index);
    if (held === undefined) {
      const n = this.shown.get(index);
      if (n !== undefined && n !== null && text !== '') this.sink.grow(n, text);
      return;
    }
    const next = held + text;
    if (this.holding(next)) {
      this.held.set(index, next);
      return;
    }
    this.held.delete(index);
    this.shown.set(index, this.sink.add(clip(next, PART_TEXT_MAX)));
  }
}
