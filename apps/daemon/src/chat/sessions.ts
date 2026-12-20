import { errMsg, log } from '@metro-labs/core/log';
import { chatSessionIdOf } from '@metro-labs/core/session-paths';
import { ApiError } from '@metro-labs/http/api-error';

const READ_FAILED = "Metro could not read this chat's session from api.metro.box. Try again.";
const UNREAD = "Metro has not read this chat's session from api.metro.box yet, so the agent did not start this reply. Send the message again.";

export interface ChatSessionStore {
  read: (chat: string) => Promise<string | null>;
  save: (chat: string, session: string) => Promise<void>;
  gone: (err: unknown) => boolean;
}

export interface ChatSessionMap {
  load: (chat: string) => Promise<void>;
  resumeOf: (chat: string) => string | null;
  keep: (chat: string, session: string) => void;
}

export interface CarryCounts {
  moved: number;
  gone: number;
  failed: number;
}

type Carried = keyof CarryCounts;

export class ChatSessions implements ChatSessionMap {
  private readonly known = new Map<string, string | null>();
  private readonly reads = new Map<string, Promise<void>>();
  private readonly unsaved = new Set<string>();
  private readonly saving = new Set<string>();
  private carried = new Map<string, string>();

  constructor(private readonly store: ChatSessionStore) {}

  async load(chat: string): Promise<void> {
    if (this.known.has(chat)) {
      this.retrySave(chat);
      return;
    }
    try {
      await this.readOnce(chat);
    } catch (err) {
      log.warn({ err: errMsg(err), chat }, "chat: Metro could not read this chat's session from api.metro.box, so nothing runs on it, never a new session in its place");
      throw new ApiError(READ_FAILED, 503);
    }
  }

  resumeOf(chat: string): string | null {
    const session = this.known.get(chat);
    if (session === undefined) throw new ApiError(UNREAD, 503);
    return session;
  }

  of(chat: string): string | null {
    return this.known.get(chat) ?? null;
  }

  chatOf(session: string): string | null {
    for (const [chat, kept] of this.known) if (kept === session) return chat;
    return null;
  }

  keep(chat: string, session: string): void {
    if (chatSessionIdOf(session) === null || this.known.get(chat) === session) return;
    this.known.set(chat, session);
    this.unsaved.add(chat);
    this.retrySave(chat);
  }

  carry(entries: ReadonlyMap<string, string>): void {
    this.carried = new Map(entries);
  }

  dropCarried(): void {
    this.carried.clear();
  }

  async confirmCarried(pause: () => Promise<void>): Promise<CarryCounts> {
    const counts: CarryCounts = { moved: 0, gone: 0, failed: 0 };
    for (const chat of [...this.carried.keys()]) {
      const asked = !this.known.has(chat) || this.unsaved.has(chat);
      const done = await this.confirmOne(chat);
      counts[done] += 1;
      if (done === 'failed') break;
      if (asked) await pause();
    }
    return counts;
  }

  private async confirmOne(chat: string): Promise<Carried> {
    try {
      if (!this.known.has(chat)) await this.readOnce(chat);
      const session = this.known.get(chat);
      if (this.unsaved.has(chat) && session !== undefined && session !== null) await this.saveNow(chat, session);
      return 'moved';
    } catch (err) {
      return this.store.gone(err) ? 'gone' : 'failed';
    }
  }

  private async readOnce(chat: string): Promise<void> {
    const reading = this.reads.get(chat) ?? this.read(chat);
    this.reads.set(chat, reading);
    try {
      await reading;
    } finally {
      this.reads.delete(chat);
    }
  }

  private async read(chat: string): Promise<void> {
    const metro = await this.store.read(chat);
    const carried = metro === null ? this.carried.get(chat) : undefined;
    if (carried !== undefined) await this.store.save(chat, carried);
    if (!this.known.has(chat)) this.known.set(chat, metro ?? carried ?? null);
  }

  private async saveNow(chat: string, session: string): Promise<void> {
    await this.store.save(chat, session);
    if (this.known.get(chat) === session) this.unsaved.delete(chat);
  }

  private retrySave(chat: string): void {
    const session = this.known.get(chat);
    if (!this.unsaved.has(chat) || this.saving.has(chat) || session === undefined || session === null) return;
    this.saving.add(chat);
    this.saveNow(chat, session).then(
      () => {
        this.saving.delete(chat);
      },
      (err: unknown) => {
        this.saving.delete(chat);
        log.warn({ err: errMsg(err), chat }, 'chat: the session of this chat could not be kept in Metro, so Metro tries again before its next message');
      },
    );
  }
}
