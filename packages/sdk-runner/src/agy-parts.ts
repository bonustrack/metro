import { CHAT_PARTS_MAX, chatName, clip, PART_TEXT_MAX, type ChatPart, type ToolPart, type TurnEvent } from '@metro-labs/core/chat';
import { isPass, mayBePass } from '@metro-labs/core/chat-agents';
import { inputText } from '@metro-labs/core/chat-worker';
import type { AgyTool } from './agy-tools.js';
import type { SessionLine } from './chat-lines.js';
import type { Outcome } from './chat-reply.js';

interface OpenText {
  n: number;
  note: boolean;
}

export class AgyParts {
  readonly parts: ChatPart[] = [];
  private open: OpenText | null = null;
  private readonly tools = new Map<string, number>();
  private said = 0;
  private held = '';
  private passes = 0;

  constructor(private readonly emit: (event: TurnEvent) => void, private readonly answers = false) {}

  get spoke(): boolean {
    return this.said > 0;
  }

  get passed(): boolean {
    this.flush();
    return this.said === 0 && this.passes > 0;
  }

  text(d: string, note: boolean): void {
    if (d === '') return;
    if (note) this.flush();
    const starts = !note && this.open?.note !== false;
    const text = starts ? this.held + d : d;
    this.held = starts && this.answers && mayBePass(text) ? text : '';
    if (this.held === '') this.write(text, note);
  }

  flush(): void {
    const held = this.held;
    this.held = '';
    if (isPass(held)) this.passes += 1;
    else if (held !== '') this.write(held, false);
  }

  private write(d: string, note: boolean): void {
    const n = this.open?.note === note ? this.open.n : this.start(note);
    const part = n === null ? undefined : this.parts[n];
    if (n === null || part?.type !== 'text') return;
    this.parts[n] = { ...part, text: clip(part.text + d, PART_TEXT_MAX) };
    this.emit({ t: 'delta', n, d });
  }

  tool(call: AgyTool): void {
    this.flush();
    this.open = null;
    const known = this.tools.get(call.id);
    const part: ToolPart = { type: 'tool', id: chatName(call.id), name: chatName(call.name), input: inputText(call.input), result: call.ended ? call.result : null, ok: call.ended ? call.ok : null };
    if (known !== undefined) {
      if (call.ended) this.put(known, part);
      return;
    }
    const n = this.add(part);
    if (n !== null) this.tools.set(call.id, n);
  }

  reserve(): number | null {
    this.flush();
    this.open = null;
    if (this.parts.length >= CHAT_PARTS_MAX) return null;
    this.parts.push({ type: 'text', text: '' });
    this.said += 1;
    return this.parts.length - 1;
  }

  private start(note: boolean): number | null {
    const n = this.add(note ? { type: 'text', text: '', note: true } : { type: 'text', text: '' });
    if (n !== null && !note) this.said += 1;
    this.open = n === null ? null : { n, note };
    return n;
  }

  private add(part: ChatPart): number | null {
    if (this.parts.length >= CHAT_PARTS_MAX) return null;
    const n = this.parts.length;
    this.put(n, part);
    return n;
  }

  private put(n: number, part: ChatPart): void {
    this.parts[n] = part;
    this.emit({ t: 'part', n, part });
  }
}

export class AgyReply {
  readonly parts: AgyParts;
  stopping = false;
  sent = false;
  private ended = false;

  constructor(readonly id: string, private readonly out: (line: SessionLine) => void, private readonly quiet = false) {
    this.parts = new AgyParts((event) => { this.out({ ...event, r: id }); }, !quiet);
  }

  get settled(): boolean {
    this.parts.flush();
    return this.parts.spoke || this.quiet;
  }

  get done(): boolean {
    return this.ended;
  }

  finish(outcome: Outcome, tokens = 0): void {
    if (this.ended) return;
    this.ended = true;
    this.parts.flush();
    this.out({ t: 'done', ...outcome, ...(tokens > 0 ? { tokens } : {}), r: this.id });
  }
}
