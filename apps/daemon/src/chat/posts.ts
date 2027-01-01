import { CHAT_PARTS_MAX, fitReply, type ChatPart, type ChatReply } from '@metro-labs/core/chat';
import { newId } from '@metro-labs/core/ids';
import { errMsg, log } from '@metro-labs/core/log';
import { retrySave, type DeliveryDeps, type SavedPost } from './delivery.js';

const HOLD_RETRY_MS = 5 * 60_000;
const HOLD_MAX_MS = 3 * 60 * 60_000;
const GATHERED: ChatPart = { type: 'text', text: 'The agent posted more messages in this chat than metro.box takes in an hour, so Metro gathered them here.' };

interface Held {
  id: string;
  after: string;
  parts: ChatPart[];
  since: number;
  timer: ReturnType<typeof setTimeout> | null;
}

export class ChatPosts {
  private readonly held = new Map<string, Held>();

  constructor(private readonly deps: DeliveryDeps & { holdRetryMs?: number }) {}

  private get retryMs(): number {
    return this.deps.holdRetryMs ?? HOLD_RETRY_MS;
  }

  hold(saved: SavedPost): void {
    const known = this.held.get(saved.chat);
    const held: Held = known ?? { id: newId(), after: saved.after, parts: [], since: this.deps.now(), timer: null };
    held.after = saved.after;
    held.parts = [...held.parts, ...saved.reply.parts].slice(-(CHAT_PARTS_MAX - 1));
    this.held.set(saved.chat, held);
    log.warn({ chat: saved.chat, parts: held.parts.length }, 'chat: metro.box takes no more posts in this chat this hour, so Metro gathers them');
    held.timer ??= setTimeout(() => { this.release(saved.chat); }, this.retryMs);
  }

  reanchor(chat: string, from: string, to: string): void {
    const held = this.held.get(chat);
    if (held?.after === from) held.after = to;
  }

  private release(chat: string): void {
    const held = this.held.get(chat);
    const post = this.deps.followUp;
    if (held === undefined || post === undefined) return;
    held.timer = null;
    const reply: ChatReply = { parts: [GATHERED, ...held.parts], state: 'done', error: null };
    retrySave(() => post({ chat, id: held.id, after: held.after, reply: fitReply(reply) }), held.id, this.deps)
      .then(({ saved, limited }) => {
        if (saved || this.deps.now() - held.since > HOLD_MAX_MS) {
          if (!saved) log.warn({ chat, parts: held.parts.length }, 'chat: the gathered posts could not be saved for hours, so they are dropped');
          this.held.delete(chat);
          return;
        }
        if (limited || !saved) held.timer = setTimeout(() => { this.release(chat); }, this.retryMs);
      })
      .catch((err: unknown) => {
        log.warn({ err: errMsg(err), chat }, 'chat: the gathered posts could not be saved');
      });
  }
}
