import { fitReply, type ChatPart, type ChatReply } from '@metro-labs/core/chat';
import { endsInPass, isKeep } from '@metro-labs/core/chat-agents';
import { asidesOfContext } from '@metro-labs/core/chat-mentions';
import { isRecord } from '@metro-labs/core/is-record';
import { errMsg, log } from '@metro-labs/core/log';
import { retrySave, type DeliveryDeps, type Saved } from './delivery.js';
import type { RunTurn, TurnInput } from './queue.js';
import type { Turn } from './turn.js';

const BEAT_MS = 60_000;

export interface RunDeps extends DeliveryDeps {
  beatMs?: number;
}

interface Held {
  input: RunTurn;
  draft: ChatReply | null;
  cut: boolean;
  beat: ReturnType<typeof setInterval>;
}

interface RunHooks {
  over: (input: RunTurn) => void;
  again: (input: RunTurn) => void;
}

type End = { pass: true } | { failed: true } | { reply: ChatReply };

const PASSED: End = { pass: true };

const isRun = (input: TurnInput): input is RunTurn => input.run !== undefined;

const isText = (part: ChatPart): part is Extract<ChatPart, { type: 'text' }> => part.type === 'text' && part.note !== true;

const lastText = (parts: readonly ChatPart[]): string => parts.findLast(isText)?.text ?? '';

const hasWords = (parts: readonly ChatPart[]): boolean => parts.some((part) => part.type === 'file' || (isText(part) && part.text.trim() !== ''));

function joined(draft: ChatReply, next: ChatReply, parts: ChatPart[]): End {
  const tokens = (draft.tokens ?? 0) + (next.tokens ?? 0);
  return { reply: { ...next, parts, ms: (draft.ms ?? 0) + (next.ms ?? 0), ...(tokens === 0 ? {} : { tokens }) } };
}

function saidEnd(reply: ChatReply, draft: ChatReply | null): End {
  const last = lastText(reply.parts);
  if (draft !== null && isKeep(last)) return joined(draft, reply, draft.parts);
  if (endsInPass(last) || !hasWords(reply.parts)) return PASSED;
  return draft === null ? { reply } : joined(draft, reply, [...draft.parts.filter((part) => !isText(part)), ...reply.parts]);
}

export function runEnd(reply: ChatReply, draft: ChatReply | null, cut = false): End {
  if (cut || reply.state === 'error') return draft === null ? { failed: true } : { reply: draft };
  return reply.state === 'stopped' ? PASSED : saidEnd(reply, draft);
}

function recheckIn(answer: unknown): { text: string; context: string } | null {
  const recheck = isRecord(answer) && answer.outcome === 'recheck' ? answer.recheck : null;
  return isRecord(recheck) && typeof recheck.text === 'string' && typeof recheck.context === 'string' ? { text: recheck.text, context: recheck.context } : null;
}

export class ChannelRuns {
  private readonly held = new Map<string, Held>();
  private closed = false;

  constructor(private readonly deps: RunDeps, private readonly hooks: RunHooks) {}

  took(input: RunTurn, draft: ChatReply | null = null): void {
    const beat = setInterval(() => { this.alive(input); }, this.deps.beatMs ?? BEAT_MS);
    this.held.set(input.id, { input, draft, cut: false, beat });
  }

  ended(turn: Turn, cut: boolean): RunTurn | undefined {
    const held = this.held.get(turn.id);
    if (held !== undefined) held.cut = cut;
    return held?.input;
  }

  readonly deliver = async (turn: Turn): Promise<Saved> => {
    const held = this.held.get(turn.id);
    const end = held === undefined ? PASSED : runEnd(turn.reply(), held.draft, held.cut);
    let answer: unknown = null;
    const done = held === undefined ? { saved: true, gone: false, limited: false } : await retrySave(async () => { answer = await this.tell(held.input, 'reply' in end ? { reply: fitReply(end.reply) } : { ...end }); }, turn.id, this.deps);
    this.drop(turn.id);
    turn.delivered(done.saved, this.deps.now());
    const recheck = recheckIn(answer);
    if (held !== undefined && recheck !== null && 'reply' in end) this.recheck(held.input, end.reply, recheck);
    return done;
  };

  released(inputs: readonly TurnInput[]): string[] {
    for (const input of inputs) if (isRun(input)) this.release(input);
    return inputs.filter((input) => !isRun(input)).map((input) => input.id);
  }

  private release(input: RunTurn): void {
    this.drop(input.id);
    this.tell(input, PASSED).catch((err: unknown) => {
      log.info({ err: errMsg(err), chat: input.chat, run: input.run.id }, 'chat: metro.box was not told that a stopped turn ended, so it ends there by itself');
    });
  }

  forget(chat: string): void {
    for (const [id, { input }] of this.held) if (input.chat === chat) this.drop(id);
  }

  close(): void {
    this.closed = true;
    for (const { beat } of this.held.values()) clearInterval(beat);
  }

  private recheck(input: RunTurn, draft: ChatReply, { text, context }: { text: string; context: string }): void {
    if (this.closed) return;
    const next: RunTurn = { ...input, prompt: text, asides: asidesOfContext(context) };
    this.took(next, draft);
    try {
      this.hooks.again(next);
    } catch (err) {
      this.drop(next.id);
      log.warn({ err: errMsg(err), chat: input.chat, run: input.run.id }, 'chat: a draft could not go back to the agent, so metro.box asks again later');
    }
  }

  private drop(id: string): void {
    clearInterval(this.held.get(id)?.beat);
    this.held.delete(id);
  }

  private tell({ chat, run }: RunTurn, body: Record<string, unknown>): Promise<Record<string, unknown>> {
    return this.deps.run === undefined ? Promise.reject(new Error('this box cannot answer for a channel')) : this.deps.run({ chat, run: run.id, ...body });
  }

  private alive(input: RunTurn): void {
    this.tell(input, { alive: true }).then(
      () => undefined,
      (err: unknown) => {
        const over = this.deps.refused?.(err) === true;
        log.info({ err: errMsg(err), chat: input.chat, run: input.run.id, over }, 'chat: metro.box did not keep a turn of a channel');
        if (over && this.held.has(input.id)) this.hooks.over(input);
      },
    );
  }
}
