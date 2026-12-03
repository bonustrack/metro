import type { HookCallback, HookInput, HookJSONOutput, SDKMessage } from '@anthropic-ai/claude-agent-sdk';

export const CONNECTOR_CALL = 'mcp__metro__tool_call';

const WORKER_TOOLS: ReadonlySet<string> = new Set(['Agent', 'Task']);
const WAIT_MS = 2_000;
const STEP_MS = 25;
const KEPT_MAX = 2_000;

export interface CallLine {
  t: 'call';
  id: string;
  of: string[];
}

const later = (ms: number): Promise<void> => new Promise((resolve) => { setTimeout(resolve, ms); });

export class ChatAskers {
  private readonly owners = new Map<string, readonly string[]>();
  private readonly reported = new Set<string>();

  constructor(
    private readonly main: () => readonly string[],
    private readonly out: (line: CallLine) => void,
    private readonly waitMs = WAIT_MS,
  ) {}

  observe(message: SDKMessage): string[] {
    if (message.type !== 'system') return [];
    if (message.subtype === 'task_started' && message.tool_use_id !== undefined) this.keep(message.task_id, this.ownersOfTool(message.tool_use_id));
    if (message.subtype !== 'task_notification') return [];
    const ended = [...(this.owners.get(message.task_id) ?? this.ownersOfTool(message.tool_use_id))];
    for (const owner of ended) this.reported.add(owner);
    return ended;
  }

  takeReported(): string[] {
    const taken = [...this.reported];
    this.reported.clear();
    return taken;
  }

  readonly hook: HookCallback = async (input) => {
    if (input.hook_event_name !== 'PreToolUse' || (!WORKER_TOOLS.has(input.tool_name) && input.tool_name !== CONNECTOR_CALL)) return {};
    await later(0);
    const owners = await this.ownersOf(input);
    if (input.tool_name === CONNECTOR_CALL) this.out({ t: 'call', id: input.tool_use_id, of: owners });
    else this.keep(input.tool_use_id, owners);
    return {};
  };

  withHook(next: HookCallback): HookCallback {
    return async (input, id, options): Promise<HookJSONOutput> => {
      await this.hook(input, id, options);
      return next(input, id, options);
    };
  }

  private async ownersOf(input: HookInput): Promise<string[]> {
    const agent = input.agent_id;
    if (agent === undefined) return [...this.main()];
    for (let waited = 0; !this.owners.has(agent) && waited < this.waitMs; waited += STEP_MS) await later(STEP_MS);
    return [...(this.owners.get(agent) ?? [])];
  }

  private ownersOfTool(tool: string | undefined): readonly string[] {
    return tool === undefined ? [] : (this.owners.get(tool) ?? []);
  }

  private keep(key: string, owners: readonly string[]): void {
    this.owners.delete(key);
    this.owners.set(key, [...new Set(owners)]);
    if (this.owners.size > KEPT_MAX) this.owners.delete(this.owners.keys().next().value ?? key);
  }
}
