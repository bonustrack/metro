import { errMsg, log } from '@metro-labs/core/log';
import { deliverReply, inOrder, type DeliveryDeps, type Saved } from './delivery.js';
import type { Turn } from './turn.js';

export async function closed(left: () => { unsaved: number; sessions: number }, waitMs: number): Promise<void> {
  const until = Date.now() + waitMs;
  const open = (): boolean => left().unsaved > 0 || left().sessions > 0;
  while (open() && Date.now() < until) await new Promise((resolve) => setTimeout(resolve, 100));
  if (left().unsaved > 0) log.warn(left(), 'chat: Metro stops before metro.box took every reply and note of its chats, so those are lost');
  else if (open()) log.info(left(), 'chat: Metro stops while some agent sessions have not ended yet; metro.box has every reply they gave');
}

export class ReplySaves {
  private running = 0;
  private readonly order = new Map<string, Promise<void>>();

  constructor(private readonly deps: DeliveryDeps, private readonly settled: (turn: Turn, saved: Pick<Saved, 'gone' | 'limited'>) => void, private readonly inMemory: (chat: string) => boolean = () => false, private readonly run: (turn: Turn) => Promise<Saved> = (turn) => deliverReply(turn, deps)) {}

  get waiting(): number {
    return this.running;
  }

  again(turn: Turn): void {
    if (!this.inMemory(turn.chat)) log.info({ chat: turn.chat, turn: turn.id, delivery: turn.delivery }, 'chat: this message was already answered here, so it is not run again');
    if (turn.delivery !== 'failed') return;
    turn.redelivering();
    this.save(turn);
  }

  save(turn: Turn): void {
    if (this.inMemory(turn.chat)) {
      turn.delivered(true, this.deps.now());
      this.settled(turn, { gone: false, limited: false });
      return;
    }
    this.running += 1;
    inOrder(this.order, turn.id, () => (turn.kind === 'run' ? this.run(turn) : deliverReply(turn, this.deps))
      .catch((err: unknown) => {
        log.warn({ err: errMsg(err), turn: turn.id }, 'chat: the reply could not be saved');
        turn.delivered(false, this.deps.now());
        return { gone: false, limited: false };
      })
      .then((saved) => {
        this.running -= 1;
        this.settled(turn, saved);
      }));
  }
}
