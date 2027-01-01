import { CHAT_QUEUE_MAX, type ChatEffort, type ChatModel, type ChatSender } from '@metro-labs/core/chat';
import type { ChatAside } from '@metro-labs/core/chat-mentions';
import { sessionMessageText, type SessionMessage } from '@metro-labs/core/chat-sessions';
import { ApiError } from '@metro-labs/http/api-error';
import type { EphemeralHistory } from './ephemeral.js';
import type { MissingFile, TurnFile } from './files.js';
import { NO_REPLY } from './turn-limits.js';

export interface GoOnInput {
  note: string;
  open: TurnInput[];
  after: string;
  answers: string[];
  covers: string[];
  post: boolean;
}

export interface RunInput {
  id: string;
  after: string;
}

export interface TurnInput {
  id: string;
  chat: string;
  author: string;
  prompt: string;
  from: ChatSender;
  files?: TurnFile[];
  missing?: MissingFile[];
  asides?: ChatAside[];
  effort?: ChatEffort | null;
  model?: ChatModel | null;
  goOn?: GoOnInput;
  ephemeral?: boolean;
  history?: EphemeralHistory | null;
  via?: SessionMessage;
  run?: RunInput;
}

export type RunTurn = TurnInput & { run: RunInput };

const FULL = `The agent already has ${String(CHAT_QUEUE_MAX)} messages waiting in this chat. Wait for its reply, or stop it.`;

function saidBy({ prompt, from, via, run }: TurnInput): Record<string, unknown> {
  if (run !== undefined) return { prompt, quiet: true };
  return via === undefined ? { prompt, from } : { prompt: sessionMessageText(via, prompt) };
}

const messageOf = ({ files = [], missing = [], asides = [], ...input }: TurnInput): Record<string, unknown> => ({
  ...saidBy(input),
  ...(files.length === 0 ? {} : { files }),
  ...(missing.length === 0 ? {} : { missing }),
  ...(asides.length === 0 ? {} : { asides }),
});

export const isOwnMessage = ({ author, via, goOn, run, ephemeral }: TurnInput, user: string): boolean => author === user && via === undefined && goOn === undefined && run === undefined && ephemeral !== true;

const saidOf = (input: TurnInput): Record<string, unknown> => (input.goOn === undefined ? messageOf(input) : { messages: [{ prompt: input.goOn.note }, ...input.goOn.open.map(messageOf)] });

const choiceOf = ({ effort, model }: TurnInput): Record<string, unknown> => ({
  ...(effort === undefined || effort === null ? {} : { effort }),
  ...(model === undefined || model === null ? {} : { model }),
});

export function turnLine(input: TurnInput, resume?: string | null): Record<string, unknown> {
  return { t: 'turn', id: input.id, ...saidOf(input), ...(resume === undefined ? {} : { chat: input.chat, resume }), ...(input.ephemeral === true ? { ephemeral: true } : {}), ...choiceOf(input) };
}

export class ChatQueues {
  private readonly queues = new Map<string, TurnInput[]>();
  private readonly waiters = new Map<string, Set<() => void>>();

  chats(): string[] {
    return [...this.queues.keys()];
  }

  ids(chat: string): string[] {
    return (this.queues.get(chat) ?? []).map((input) => input.id);
  }

  waiting(chat: string): boolean {
    return this.queues.has(chat);
  }

  first(chat: string): TurnInput | undefined {
    return this.queues.get(chat)?.[0];
  }

  chatOf(id: string): string | null {
    for (const [chat, inputs] of this.queues) if (inputs.some((input) => input.id === id)) return chat;
    return null;
  }

  find(id: string): TurnInput | undefined {
    return [...this.queues.values()].flat().find((input) => input.id === id);
  }

  remove(chat: string, id: string): void {
    const rest = (this.queues.get(chat) ?? []).filter((input) => input.id !== id);
    if (rest.length === 0) this.queues.delete(chat);
    else this.queues.set(chat, rest);
    this.wake(chat);
  }

  reanchor(chat: string, from: string, to: string): void {
    for (const { goOn } of this.queues.get(chat) ?? []) if (goOn?.after === from) goOn.after = to;
  }

  add(input: TurnInput): void {
    const inputs = this.queues.get(input.chat) ?? [];
    if (inputs.some((queued) => queued.id === input.id)) return;
    if (inputs.length >= CHAT_QUEUE_MAX) throw new ApiError(FULL, 409);
    this.queues.set(input.chat, [...inputs, input]);
    this.wake(input.chat);
  }

  take(chat: string): TurnInput[] {
    const inputs = this.queues.get(chat) ?? [];
    this.queues.delete(chat);
    this.wake(chat);
    return inputs;
  }

  async moved(id: string, waitMs: number): Promise<string> {
    const chat = this.chatOf(id);
    if (chat === null) throw new ApiError(NO_REPLY, 404);
    await this.changed(chat, waitMs);
    return chat;
  }

  async changed(chat: string, waitMs: number): Promise<void> {
    await new Promise<void>((resolve) => {
      const waiters = this.waiters.get(chat) ?? new Set<() => void>();
      const done = (): void => {
        clearTimeout(timer);
        waiters.delete(done);
        if (waiters.size === 0 && this.waiters.get(chat) === waiters) this.waiters.delete(chat);
        resolve();
      };
      const timer = setTimeout(done, waitMs);
      waiters.add(done);
      this.waiters.set(chat, waiters);
    });
  }

  private wake(chat: string): void {
    const waiting = [...(this.waiters.get(chat) ?? [])];
    for (const done of waiting) done();
  }
}
