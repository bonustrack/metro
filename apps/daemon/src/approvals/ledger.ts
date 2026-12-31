import { APPROVAL_PENDING_MAX, APPROVAL_USE_MS } from '@metro-labs/http/approval-rules';

export type AskAnswer = 'allow' | 'deny' | 'expired';

export type AskState = 'pending' | AskAnswer | 'used';

export interface AskedCall {
  digest: string;
  chat: string;
  agent: string;
  asker: string;
}

export interface VideoChoice {
  source: string;
  request: string;
  model: string;
  audio: boolean | null;
}

export interface Ask extends AskedCall {
  id: string;
  video: VideoChoice;
  state: AskState;
  answeredAt: number;
}

export type Spent = 'unknown' | 'other' | 'late' | 'expired' | 'used';

export type Verdict = { kind: 'ready'; ask: Ask } | { kind: 'waiting' | 'denied' } | { kind: 'spent'; why: Spent };

export const ASKS_KEPT_MAX = 500;

const sameCall = (a: AskedCall, b: AskedCall): boolean =>
  a.digest === b.digest && a.chat === b.chat && a.agent === b.agent && a.asker === b.asker;

const usable = (ask: Ask, now: number): boolean => ask.state === 'allow' && now - ask.answeredAt <= APPROVAL_USE_MS;

function judged(ask: Ask, now: number): Verdict {
  if (ask.state === 'pending') return { kind: 'waiting' };
  if (ask.state === 'deny') return { kind: 'denied' };
  if (ask.state !== 'allow') return { kind: 'spent', why: ask.state };
  return usable(ask, now) ? { kind: 'ready', ask } : { kind: 'spent', why: 'late' };
}

export class AskLedger {
  private readonly asks = new Map<string, Ask>();

  has(id: string): boolean {
    return this.asks.has(id);
  }

  videoChoice(id: string, source: string, call: Omit<AskedCall, 'digest'>): VideoChoice | undefined {
    const ask = this.asks.get(id);
    if (ask?.video.source !== source || ask.chat !== call.chat || ask.agent !== call.agent || ask.asker !== call.asker) return undefined;
    return ask.video;
  }

  judge(id: string, call: AskedCall, now: number): Verdict {
    const ask = this.asks.get(id);
    if (ask === undefined) return { kind: 'spent', why: 'unknown' };
    return sameCall(ask, call) ? judged(ask, now) : { kind: 'spent', why: 'other' };
  }

  standing(call: AskedCall, now: number): Ask | undefined {
    const same = [...this.asks.values()].filter((ask) => sameCall(ask, call));
    return same.find((ask) => ask.state === 'pending') ?? same.find((ask) => usable(ask, now));
  }

  ask(id: string, call: AskedCall, video: VideoChoice): Ask | undefined {
    const waiting = [...this.asks.values()].filter((ask) => ask.state === 'pending').length;
    if (waiting >= APPROVAL_PENDING_MAX || this.asks.has(id)) return undefined;
    for (const [old, ask] of this.asks) {
      if (this.asks.size < ASKS_KEPT_MAX) break;
      if (ask.state !== 'pending') this.asks.delete(old);
    }
    const ask: Ask = { ...call, id, video, state: 'pending', answeredAt: 0 };
    this.asks.set(id, ask);
    return ask;
  }

  settle(id: string, answer: AskAnswer, now: number): void {
    const ask = this.asks.get(id);
    if (ask?.state !== 'pending') return;
    ask.state = answer;
    ask.answeredAt = now;
  }

  use(ask: Ask, now: number): boolean {
    if (this.asks.get(ask.id) !== ask || !usable(ask, now)) return false;
    ask.state = 'used';
    return true;
  }

  clear(): void {
    this.asks.clear();
  }
}
