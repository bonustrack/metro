import { errMsg, log } from '@metro-labs/core/log';
import { chatSessionIdOf, runtimeSessionsAfter, sessionRuntimeOf, type RuntimeSessions, type SessionLeft, type SessionRuntime } from '@metro-labs/core/session-paths';
import { ApiError } from '@metro-labs/http/api-error';

const READ_FAILED = "Metro could not read this chat's session from api.metro.box. Try again.";
const UNREAD = "Metro has not read this chat's session from api.metro.box yet, so the agent did not start this reply. Send the message again.";

export interface StoredSession {
  session: string | null;
  sessions: RuntimeSessions;
}

export interface ChatSessionStore {
  read: (chat: string) => Promise<StoredSession>;
  save: (chat: string, session: string, left: SessionLeft | null) => Promise<void>;
  gone: (err: unknown) => boolean;
}

export interface ChatStart {
  current: string | null;
  resume: string | null;
  from: string | null;
}

export interface ChatSessionMap {
  load: (chat: string) => Promise<void>;
  begin: (chat: string, runtime: SessionRuntime, before: string) => ChatStart;
  keep: (chat: string, session: string) => void;
}

export function chatStartOf(current: string | null, entries: RuntimeSessions, runtime: SessionRuntime): ChatStart {
  if (current === null || sessionRuntimeOf(current) === runtime) return { current, resume: current, from: null };
  const own = entries[runtime];
  return own === undefined || own.from === null ? { current, resume: null, from: null } : { current, resume: own.session, from: own.from };
}

export interface CarryCounts {
  moved: number;
  gone: number;
  failed: number;
}

type Carried = keyof CarryCounts;

export class ChatSessions implements ChatSessionMap {
  private readonly known = new Map<string, string | null>();
  private readonly entries = new Map<string, RuntimeSessions>();
  private readonly leaving = new Map<string, SessionLeft>();
  private readonly reads = new Map<string, Promise<void>>();
  private readonly unsaved = new Map<string, SessionLeft | null>();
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

  begin(chat: string, runtime: SessionRuntime, before: string): ChatStart {
    const current = this.known.get(chat);
    if (current === undefined) throw new ApiError(UNREAD, 503);
    const start = chatStartOf(current, this.entries.get(chat) ?? {}, runtime);
    if (current !== null && sessionRuntimeOf(current) !== runtime) this.leaving.set(chat, { session: current, before });
    else this.leaving.delete(chat);
    return start;
  }

  of(chat: string): string | null {
    return this.known.get(chat) ?? null;
  }

  chatOf(session: string): string | null {
    for (const [chat, kept] of this.known) if (kept === session) return chat;
    return null;
  }

  keep(chat: string, session: string): void {
    const current = this.known.get(chat) ?? null;
    if (chatSessionIdOf(session) === null || current === session) return;
    const left = this.leaving.get(chat) ?? this.unsaved.get(chat) ?? null;
    this.leaving.delete(chat);
    this.entries.set(chat, runtimeSessionsAfter(this.entries.get(chat) ?? {}, current, session, left));
    this.known.set(chat, session);
    this.unsaved.set(chat, left);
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
    const carried = metro.session === null ? this.carried.get(chat) : undefined;
    if (carried !== undefined) await this.store.save(chat, carried, null);
    if (this.known.has(chat)) return;
    this.known.set(chat, metro.session ?? carried ?? null);
    this.entries.set(chat, metro.sessions);
  }

  private async saveNow(chat: string, session: string): Promise<void> {
    await this.store.save(chat, session, this.unsaved.get(chat) ?? null);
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
