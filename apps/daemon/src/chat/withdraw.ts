import { log } from '@metro-labs/core/log';
import { ApiError } from '@metro-labs/http/api-error';
import type { ChatPosts } from './posts.js';
import type { ChatProcess } from './process.js';
import { isOwnMessage, type ChatQueues } from './queue.js';
import { NO_REPLY } from './turn-limits.js';
import type { Turn } from './turn.js';
import type { WorkLeft } from './work-left.js';

const DROP_WAIT_MS = 10_000;

interface Seams {
  turns: Map<string, Turn>;
  queues: ChatQueues;
  posts: ChatPosts;
  left: () => WorkLeft;
  procOf: (chat: string) => ChatProcess | undefined;
  settled: (proc: ChatProcess, id: string) => void;
  waitMs: number | undefined;
}

export class Withdrawals {
  private readonly waits = new Map<string, Set<(ok: boolean) => void>>();

  constructor(private readonly seams: Seams) {}

  async withdraw(id: string, chat: string, user: string): Promise<boolean> {
    const { queues, turns, left, procOf } = this.seams;
    const queued = queues.find(id);
    if ((queued?.chat ?? turns.get(id)?.chat ?? left().chatOf(id)) !== chat) throw new ApiError(NO_REPLY, 404);
    if (queued !== undefined) return isOwnMessage(queued, user) && this.unqueue(chat, id);
    const proc = procOf(chat);
    if (proc?.withdrawable(id, user) !== true) return false;
    const answer = this.answerTo(id);
    proc.send({ t: 'drop', id });
    return answer;
  }

  dropped(proc: ChatProcess, { r, ok }: Record<string, unknown>): void {
    const turn = typeof r === 'string' ? proc.turns.get(r) : undefined;
    const waits = typeof r === 'string' ? this.waits.get(r) : undefined;
    const gone = ok === true && turn?.done === false;
    if (gone && waits === undefined) {
      log.info({ chat: proc.chat, turn: turn.id }, 'chat: the agent gave a message back after the person was told that it stays, so it goes to the agent again');
      proc.handBack(turn);
      return;
    }
    if (gone) this.forget(proc, turn);
    for (const done of waits ?? []) done(gone);
  }

  private forget(proc: ChatProcess, turn: Turn): void {
    this.seams.turns.delete(turn.id);
    proc.forget(turn.id);
    this.over(proc.chat, turn.id);
    turn.nudge();
    this.seams.settled(proc, turn.id);
  }

  private unqueue(chat: string, id: string): boolean {
    this.seams.queues.remove(chat, id);
    this.over(chat, id);
    return true;
  }

  private over(chat: string, id: string): void {
    const proc = this.seams.procOf(chat);
    const followed = this.seams.left().withdrawn(chat, id);
    const after = proc?.lastAsked ?? followed;
    if (after !== undefined) this.reanchor(chat, id, after);
    proc?.current?.nudge();
    log.info({ chat, turn: id }, 'chat: a person took back a message the agent had not started on');
  }

  private reanchor(chat: string, from: string, to: string): void {
    for (const turn of this.seams.turns.values()) if (turn.chat === chat && turn.after === from) turn.after = to;
    this.seams.queues.reanchor(chat, from, to);
    this.seams.posts.reanchor(chat, from, to);
  }

  private answerTo(id: string): Promise<boolean> {
    return new Promise((resolve) => {
      const waits = this.waits.get(id) ?? new Set<(ok: boolean) => void>();
      const done = (ok: boolean): void => {
        clearTimeout(timer);
        waits.delete(done);
        if (waits.size === 0) this.waits.delete(id);
        resolve(ok);
      };
      const timer = setTimeout(done, this.seams.waitMs ?? DROP_WAIT_MS, false);
      waits.add(done);
      this.waits.set(id, waits);
    });
  }
}
