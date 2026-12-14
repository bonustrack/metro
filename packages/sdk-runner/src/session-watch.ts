import { isRecord } from '@metro-labs/core/is-record';

const METRO_TOOL = /^mcp__metro__(.+)$/;

export const uuidsOf = (m: Record<string, unknown>): string[] | null => {
  if (Array.isArray(m.user_message_uuids)) return m.user_message_uuids.filter((u): u is string => typeof u === 'string');
  return typeof m.user_message_uuid === 'string' ? [m.user_message_uuid] : null;
};

export const startedCommand = (m: Record<string, unknown>): string | null =>
  m.type === 'command_lifecycle' && m.state === 'started' && typeof m.command_uuid === 'string' ? m.command_uuid : null;

export const completedCommand = (m: Record<string, unknown>): string | null =>
  m.type === 'command_lifecycle' && m.state === 'completed' && typeof m.command_uuid === 'string' ? m.command_uuid : null;

const num = (value: unknown): number => (typeof value === 'number' ? value : 0);

export function contextOf(usage: unknown): number {
  if (!isRecord(usage)) return 0;
  return num(usage.input_tokens) + num(usage.cache_read_input_tokens) + num(usage.cache_creation_input_tokens);
}

export function streamedUsage(now: Record<string, unknown>, event: Record<string, unknown>): Record<string, unknown> | null {
  if (event.type === 'message_start' && isRecord(event.message)) return isRecord(event.message.usage) ? event.message.usage : {};
  return event.type === 'message_delta' && isRecord(event.usage) ? { ...now, ...event.usage } : null;
}

function toolResultIds(message: unknown): string[] {
  if (!isRecord(message) || !Array.isArray(message.content)) return [];
  return message.content.filter(isRecord).filter((b) => b.type === 'tool_result' && typeof b.tool_use_id === 'string').map((b) => String(b.tool_use_id));
}

export class SessionWatch {
  private readonly writes = new Set<string>();
  private compactingNow = false;
  private busy = false;
  private sessionStateSeen = false;
  private requiresAction = false;
  private awaitingInput: string | null = null;
  private lastContext = 0;
  private streamUsage: Record<string, unknown> = {};

  constructor(private readonly readOnly: (tool: string) => boolean, private readonly mainAsking: () => boolean = () => true) {}

  get compacting(): boolean {
    return this.compactingNow;
  }

  get context(): number {
    return this.lastContext;
  }

  get writing(): boolean {
    return this.writes.size > 0;
  }

  get safe(): boolean { return !this.busy && !this.writing && !this.compacting; }

  get admitting(): boolean {
    return this.awaitingInput === null && !(this.requiresAction && this.mainAsking()) && !this.compacting;
  }

  dispatched(uuid?: string): void {
    this.busy = true;
    this.awaitingInput = uuid ?? null;
  }

  restoreContext(context: number): void { this.lastContext = context; }

  observe(m: Record<string, unknown>): void {
    if (m.parent_tool_use_id !== null && m.parent_tool_use_id !== undefined) return;
    this.acknowledge(m);
    this.lifecycle(m);
    if (m.type === 'assistant' && isRecord(m.message)) this.assistant(m.message);
    else if (m.type === 'stream_event' && isRecord(m.event)) this.stream(m.event);
    else if (m.type === 'user') for (const id of toolResultIds(m.message)) this.writes.delete(id);
  }

  private acknowledge(m: Record<string, unknown>): void {
    if (this.awaitingInput === null) return;
    const completed = completedCommand(m) === this.awaitingInput;
    if (completed || startedCommand(m) === this.awaitingInput || uuidsOf(m)?.includes(this.awaitingInput)) this.awaitingInput = null;
  }

  private lifecycle(m: Record<string, unknown>): void {
    if (m.type === 'system') this.system(m);
    else if (m.type === 'result' && !this.sessionStateSeen) {
      this.busy = typeof m.queued_turn_count === 'number' && m.queued_turn_count > 0;
      this.writes.clear();
    }
    if (m.type === 'assistant' || m.type === 'stream_event' || startedCommand(m) !== null) this.busy = true;
  }

  private system(m: Record<string, unknown>): void {
    if (m.subtype === 'session_state_changed') this.sessionState(m.state);
    else if (m.subtype === 'status') this.compactingNow = m.status === 'compacting';
    else if (m.subtype === 'compact_boundary') {
      this.compactingNow = false;
      this.lastContext = 0;
      this.streamUsage = {};
    }
  }

  private sessionState(state: unknown): void {
    this.sessionStateSeen = true;
    if (state === 'running' || state === 'requires_action') {
      this.busy = true;
      this.requiresAction = state === 'requires_action';
    } else if (state === 'idle') {
      this.busy = false;
      this.requiresAction = false;
      this.writes.clear();
    }
  }

  private stream(event: Record<string, unknown>): void {
    const usage = streamedUsage(this.streamUsage, event);
    if (usage === null) return;
    this.streamUsage = usage;
    this.lastContext = contextOf(usage) || this.lastContext;
  }

  private assistant(message: Record<string, unknown>): void {
    this.lastContext = contextOf(message.usage) || this.lastContext;
    if (!Array.isArray(message.content)) return;
    for (const block of message.content.filter(isRecord)) {
      if (block.type !== 'tool_use' || typeof block.id !== 'string' || typeof block.name !== 'string') continue;
      const tool = METRO_TOOL.exec(block.name)?.[1];
      if (tool !== undefined && !this.readOnly(tool)) this.writes.add(block.id);
    }
  }
}
