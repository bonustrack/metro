import type { HookCallback, HookInput, HookJSONOutput, SDKMessage } from '@anthropic-ai/claude-agent-sdk';

export const METRO_TOOLS = 'mcp__metro__.*';
export const STARTERS = 'SendMessage|Bash';

const METRO_PREFIX = 'mcp__metro__';
const OWNED_TOOLS: ReadonlySet<string> = new Set(['Agent', 'Task', 'SendMessage', 'Bash']);
const WAIT_MS = 2_000;
const STEP_MS = 25;
const KEPT_MAX = 2_000;

export interface CallLine {
  t: 'call';
  id: string;
  of: string[];
}

export interface AskLine {
  t: 'ask';
  id: string;
  of: string[];
}

const later = (ms: number): Promise<void> => new Promise((resolve) => { setTimeout(resolve, ms); });

type System = Extract<SDKMessage, { type: 'system' }>;

export class ChatAskers {
  private readonly owners = new Map<string, readonly string[]>();
  private readonly mainTools = new Set<string>();
  private readonly mainTasks = new Set<string>();
  private readonly reported = new Set<string>();

  constructor(
    private readonly main: () => readonly string[],
    private readonly out: (line: CallLine) => void,
    private readonly waitMs = WAIT_MS,
  ) {}

  observe(message: SDKMessage): string[] {
    if (message.type !== 'system') return [];
    if (message.subtype === 'task_started') this.started(message);
    return message.subtype === 'task_notification' ? this.ended(message.task_id) : [];
  }

  takeReported(): string[] {
    const taken = [...this.reported];
    this.reported.clear();
    return taken;
  }

  readonly hook: HookCallback = async (input) => {
    if (input.hook_event_name !== 'PreToolUse') return {};
    const metro = input.tool_name.startsWith(METRO_PREFIX);
    if (!metro && !OWNED_TOOLS.has(input.tool_name)) return {};
    await later(0);
    const owners = await this.ownersOf(input);
    if (metro) this.out({ t: 'call', id: input.tool_use_id, of: owners });
    else this.toolOwned(input.tool_use_id, owners, input.agent_id === undefined);
    return {};
  };

  withHook(next: HookCallback): HookCallback {
    return async (input, id, options): Promise<HookJSONOutput> => {
      await this.hook(input, id, options);
      return next(input, id, options);
    };
  }

  private started(message: Extract<System, { subtype: 'task_started' }>): void {
    const tool = message.tool_use_id;
    const owners = tool === undefined ? undefined : this.owners.get(tool);
    if (owners !== undefined) this.keep(message.task_id, owners);
    else if (!this.owners.has(message.task_id)) this.keep(message.task_id, []);
    if (tool !== undefined && this.mainTools.has(tool)) this.mainTasks.add(message.task_id);
    else if (owners !== undefined) this.mainTasks.delete(message.task_id);
  }

  private ended(task: string): string[] {
    if (!this.mainTasks.delete(task)) return [];
    const owners = [...(this.owners.get(task) ?? [])];
    for (const owner of owners) this.reported.add(owner);
    return owners;
  }

  private toolOwned(tool: string, owners: readonly string[], main: boolean): void {
    this.keep(tool, owners);
    if (main) this.mainTools.add(tool);
    while (this.mainTools.size > KEPT_MAX) this.mainTools.delete(this.mainTools.values().next().value ?? tool);
  }

  async ownersOfAgent(agent: string): Promise<string[]> {
    for (let waited = 0; !this.owners.has(agent) && waited < this.waitMs; waited += STEP_MS) await later(STEP_MS);
    return [...(this.owners.get(agent) ?? [])];
  }

  private ownersOf(input: HookInput): Promise<string[]> {
    const agent = input.agent_id;
    return agent === undefined ? Promise.resolve([...this.main()]) : this.ownersOfAgent(agent);
  }

  private keep(key: string, owners: readonly string[]): void {
    this.owners.delete(key);
    this.owners.set(key, [...new Set(owners)]);
    if (this.owners.size > KEPT_MAX) this.owners.delete(this.owners.keys().next().value ?? key);
  }
}
