import { ApiError } from '@metro-labs/http/api-error';

export const PRIVATE_AWAY_MS = 10 * 60_000;
const CLOSED_KEPT_MS = 20 * 60_000;
const CLOSED = 'This private chat was closed, so nothing more can be sent in it.';
const MIXED = 'This chat is not private, so it cannot be used as one.';

export class PrivateChats {
  private readonly open = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly closed = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly resting = new Set<string>();

  constructor(private readonly away: (chat: string) => void, private readonly awayMs = PRIVATE_AWAY_MS) {}

  has(chat: string): boolean {
    return this.open.has(chat) || this.closed.has(chat);
  }

  isClosed(chat: string): boolean {
    return this.closed.has(chat);
  }

  seen(chat: string): void {
    if (this.closed.has(chat)) throw new ApiError(CLOSED, 410);
    this.touch(chat);
  }

  check(chat: string, asked: boolean, live: boolean): void {
    if (asked) {
      if (live && !this.has(chat)) throw new ApiError(MIXED, 403);
      this.seen(chat);
    } else if (this.has(chat)) throw new ApiError(MIXED, 403);
  }

  watched(chat: string): void {
    if (this.open.has(chat)) this.touch(chat);
  }

  close(chat: string): void {
    this.resting.delete(chat);
    clearTimeout(this.open.get(chat));
    this.open.delete(chat);
    clearTimeout(this.closed.get(chat));
    const timer = setTimeout(() => { this.closed.delete(chat); }, CLOSED_KEPT_MS);
    timer.unref();
    this.closed.set(chat, timer);
  }

  rest(chat: string): void {
    this.close(chat);
    this.resting.add(chat);
  }

  ended(chat: string): void {
    if (!this.resting.delete(chat)) return;
    clearTimeout(this.closed.get(chat));
    this.closed.delete(chat);
  }

  all(): string[] {
    return [...this.open.keys(), ...this.closed.keys()];
  }

  private touch(chat: string): void {
    clearTimeout(this.open.get(chat));
    const timer = setTimeout(() => { this.away(chat); }, this.awayMs);
    timer.unref();
    this.open.set(chat, timer);
  }
}
