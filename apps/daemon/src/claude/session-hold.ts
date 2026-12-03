let held: string | null = null;

export const MEMORY_MOVING = "Metro is moving this agent's memory to metro.box; it starts again in a moment";

export const sessionHold = (): string | null => held;

export function holdSessions(reason: string): void {
  held = reason;
}

export function releaseSessions(): void {
  held = null;
}
