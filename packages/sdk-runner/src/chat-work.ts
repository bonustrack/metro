import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk';
import { chatName, clip, STEP_TEXT_MAX, TOOL_TEXT_MAX, UNDER_MAX, WORKER_ID_RE, type ToolPart } from '@metro-labs/core/chat';
import { blocksOf, HANDBACK } from '@metro-labs/core/chat-worker';
import { isRecord } from '@metro-labs/core/is-record';
import type { ChatParts, ToolHooks } from './chat-parts.js';
import { THOUGHT } from './chat-text.js';

const WORK_TYPES: ReadonlySet<string> = new Set(['local_agent', 'local_workflow', 'remote_agent', 'mcp_task']);
const WORKER_TOOLS: ReadonlySet<string> = new Set(['Agent', 'Task']);
const STARTING_TOOLS: ReadonlySet<string> = new Set([...WORKER_TOOLS, 'SendMessage']);

type System = Extract<SDKMessage, { type: 'system' }>;
type TaskEnd = Extract<System, { subtype: 'task_notification' }>;

export interface LiveWorker {
  id: string;
  worker?: string;
  steps?: number;
  now?: string;
  thought?: string;
  tokens?: number;
  under?: Record<string, number>;
}

type TaskSpend = Extract<System, { subtype: 'task_progress' | 'task_notification' }>;

const NEST_MAX = 8;

export interface WorkerEnd {
  task: string;
  revised: { owner: string; n: number; part: ToolPart } | null;
}

interface Placed {
  parts: ChatParts;
  n: number;
}

const stepInput = (input: unknown): string => {
  if (!isRecord(input)) return '';
  const first = ['description', 'command', 'file_path', 'path', 'pattern', 'query', 'url', 'prompt'].map((key) => input[key]).find((value) => typeof value === 'string');
  return typeof first === 'string' ? first.replace(/\s+/g, ' ').trim() : '';
};

function reportIn(message: unknown): string | null {
  const reports = blocksOf(message).map((block) => (block.type === 'tool_use' && block.name === HANDBACK && isRecord(block.input) ? block.input.message : null));
  const report = reports.find((text) => typeof text === 'string' && text.trim() !== '');
  return typeof report === 'string' ? clip(report, TOOL_TEXT_MAX) : null;
}

const startedIn = (message: unknown): string[] =>
  blocksOf(message).flatMap((block) => (block.type === 'tool_use' && typeof block.id === 'string' && typeof block.name === 'string' && STARTING_TOOLS.has(block.name) ? [block.id] : []));

interface Steps {
  count: number;
  last: string | null;
  thought: string | null;
}

interface Woken {
  steps: number;
  now: string | null;
  thought: string | null;
}

const isStep = (block: Record<string, unknown>): boolean => block.type === 'tool_use' && typeof block.name === 'string' && block.name !== HANDBACK;

function noteOf(block: Record<string, unknown>): string[] {
  const text = block.type === 'thinking' && typeof block.thinking === 'string' ? block.thinking.trim() : '';
  return text === '' || text === THOUGHT.quiet ? [] : [clip(text, STEP_TEXT_MAX)];
}

function stepsIn(message: unknown): Steps {
  const blocks = blocksOf(message);
  const calls = blocks.filter(isStep);
  const last = calls.at(-1);
  const thought = (last === undefined ? blocks : blocks.slice(blocks.lastIndexOf(last) + 1)).flatMap(noteOf).at(-1) ?? null;
  return { count: calls.length, last: last === undefined ? null : clip(`${String(last.name)} ${stepInput(last.input)}`.trim(), STEP_TEXT_MAX), thought };
}

const moved = (steps: Steps): boolean => steps.count > 0 || steps.thought !== null;

function stepped(part: ToolPart, { count, last, thought }: Steps): ToolPart {
  const next: ToolPart = { ...part, ...(count === 0 ? {} : { steps: (part.steps ?? 0) + count }), ...(last === null ? {} : { now: last }), ...(thought === null ? {} : { thought }) };
  if (thought === null) delete next.thought;
  return next;
}

const wokenAfter = (seen: Woken | undefined, { count, last, thought }: Steps): Woken => ({ steps: (seen?.steps ?? 0) + count, now: last ?? seen?.now ?? null, thought });

const liveOf = (part: ToolPart): LiveWorker => ({
  id: part.id,
  ...(part.worker === undefined ? {} : { worker: part.worker }),
  ...(part.steps === undefined ? {} : { steps: part.steps }),
  ...(part.now === undefined ? {} : { now: part.now }),
  ...(part.thought === undefined ? {} : { thought: part.thought }),
  ...(part.tokens === undefined ? {} : { tokens: part.tokens }),
  ...(part.under === undefined ? {} : { under: part.under }),
});

export class WorkBook implements ToolHooks {
  private readonly placedTools = new Map<string, Placed>();
  private readonly taskTools = new Map<string, string>();
  private readonly workerTools = new Map<string, string>();
  private readonly reports = new Map<string, string>();
  private readonly background = new Set<string>();
  private readonly live = new Set<string>();
  private readonly spent = new Map<string, number>();
  private readonly startedBy = new Map<string, string>();
  private readonly woken = new Map<string, Woken>();

  constructor(private readonly changed: () => void = () => undefined) {}

  get running(): string[] {
    return [...this.live];
  }

  taskOf(tool: string): string | null {
    return [...this.live].find((task) => this.workerOf(task) === tool || this.taskTools.get(task) === tool) ?? null;
  }

  placed(id: string, parts: ChatParts, n: number): void {
    const found = parts.tool(id);
    if (found !== null && WORKER_TOOLS.has(found.part.name)) this.placedTools.set(id, { parts, n });
  }

  result(id: string): string | null {
    return this.reports.get(id) ?? null;
  }

  held(id: string): boolean {
    return this.background.has(id);
  }

  workers(): LiveWorker[] {
    const rows: LiveWorker[] = [];
    for (const tool of this.background) {
      const part = this.partOf(tool);
      if (part !== null) rows.push(liveOf(part));
    }
    for (const task of this.live) if (this.resumed(task)) rows.push({ id: task, worker: task, ...this.wokenOf(task) });
    return rows;
  }

  private wokenOf(task: string): Pick<LiveWorker, 'steps' | 'now' | 'thought'> {
    const seen = this.woken.get(task);
    if (seen === undefined) return {};
    return { ...(seen.steps === 0 ? {} : { steps: seen.steps }), ...(seen.now === null ? {} : { now: seen.now }), ...(seen.thought === null ? {} : { thought: seen.thought }) };
  }

  private resumed(task: string): boolean {
    const tool = this.taskTools.get(task);
    return WORKER_ID_RE.test(task) && !this.background.has(this.workerOf(task) ?? '') && (tool === undefined || !this.startedBy.has(tool));
  }

  descriptionOf(task: string): string {
    const tool = this.workerOf(task);
    const input = tool === undefined ? undefined : this.partOf(tool)?.input;
    try {
      const value: unknown = input === undefined || input === '' ? null : JSON.parse(input);
      return isRecord(value) && typeof value.description === 'string' && value.description.trim() !== '' ? value.description.trim() : 'a worker';
    } catch {
      return 'a worker';
    }
  }

  observe(message: SDKMessage): WorkerEnd | null {
    if (message.type !== 'system') {
      const parent = 'parent_tool_use_id' in message ? message.parent_tool_use_id : undefined;
      if (typeof parent === 'string' && message.type === 'assistant') this.subagent(parent, message.message);
      return null;
    }
    return this.system(message);
  }

  private system(message: System): WorkerEnd | null {
    if (message.subtype === 'task_started') this.started(message);
    else if (message.subtype === 'task_updated' && message.patch.is_backgrounded === true) this.backgrounded(this.workerOf(message.task_id));
    else if (message.subtype === 'background_tasks_changed') this.level(message.tasks);
    else if (message.subtype === 'task_progress') this.spend(message);
    else if (message.subtype === 'task_notification') return this.ended(message);
    return null;
  }

  private above(tool: string | undefined): { placed: string; below: string[] } | null {
    const below: string[] = [];
    let at = tool;
    for (let depth = 0; at !== undefined && depth < NEST_MAX; depth += 1) {
      const placed = this.placedFor(at);
      if (placed !== null) return { placed, below };
      below.push(chatName(at));
      at = this.startedBy.get(at);
    }
    return null;
  }

  private toolOf(task: string): string | undefined {
    return this.workerTools.get(task) ?? this.taskTools.get(task);
  }

  private spentUnder(placed: string): { tokens: number; under: Record<string, number> } {
    let tokens = 0;
    const under = new Map<string, number>();
    for (const [task, own] of this.spent) {
      const path = this.above(this.toolOf(task));
      if (path?.placed !== placed) continue;
      tokens += own;
      for (const tool of path.below) under.set(tool, (under.get(tool) ?? 0) + own);
    }
    return { tokens, under: Object.fromEntries([...under].slice(0, UNDER_MAX)) };
  }

  private noteSpend(message: TaskSpend): boolean {
    const tokens = message.usage?.total_tokens;
    if (typeof tokens !== 'number' || !Number.isInteger(tokens) || tokens <= 0) return false;
    if (message.tool_use_id !== undefined && !this.taskTools.has(message.task_id)) this.taskTools.set(message.task_id, message.tool_use_id);
    this.spent.set(message.task_id, tokens);
    return true;
  }

  private spend(message: TaskSpend): void {
    if (!this.noteSpend(message)) return;
    const placed = this.above(this.toolOf(message.task_id))?.placed;
    if (placed === undefined) return;
    const { tokens, under } = this.spentUnder(placed);
    if (this.partOf(placed)?.tokens === tokens) return;
    this.update(placed, (part) => ({ ...part, tokens, ...(Object.keys(under).length === 0 ? {} : { under }) }));
    if (this.background.has(placed)) this.changed();
  }

  private level(tasks: Extract<System, { subtype: 'background_tasks_changed' }>['tasks']): void {
    this.live.clear();
    for (const task of tasks) if (task.ambient !== true && WORK_TYPES.has(task.task_type)) this.live.add(task.task_id);
    this.changed();
  }

  private partOf(tool: string): ToolPart | null {
    const placed = this.placedTools.get(tool);
    return placed === undefined ? null : (placed.parts.tool(tool)?.part ?? null);
  }

  private update(tool: string, change: (part: ToolPart) => ToolPart): ToolPart | null {
    const placed = this.placedTools.get(tool);
    const part = this.partOf(tool);
    if (placed === undefined || part === null) return null;
    const next = change(part);
    placed.parts.put(placed.n, next);
    return next;
  }

  private workerOf(task: string): string | undefined {
    return this.workerTools.get(task) ?? this.taskTools.get(task);
  }

  private placedFor(tool: string): string | null {
    if (this.placedTools.has(tool)) return tool;
    for (const [task, latest] of this.taskTools) if (latest === tool) return this.workerTools.get(task) ?? null;
    return null;
  }

  private started(message: Extract<System, { subtype: 'task_started' }>): void {
    const tool = message.tool_use_id;
    if (tool === undefined) return;
    this.taskTools.set(message.task_id, tool);
    if (this.placedTools.has(tool)) this.workerTools.set(message.task_id, tool);
    const worker = this.workerTools.get(message.task_id);
    if (worker === undefined) return;
    if (worker !== tool) this.reports.delete(worker);
    if (WORKER_ID_RE.test(message.task_id)) this.update(worker, (part) => ({ ...part, worker: message.task_id }));
    if (message.is_backgrounded === true) this.backgrounded(worker);
  }

  private backgrounded(tool: string | undefined): void {
    if (tool === undefined || !this.placedTools.has(tool)) return;
    this.background.add(tool);
    this.update(tool, (part) => ({ ...part, result: null, ok: null }));
    this.changed();
  }

  private subagent(parent: string, message: unknown): void {
    for (const started of startedIn(message)) this.startedBy.set(started, parent);
    const tool = this.placedFor(parent);
    if (tool === null) {
      this.wokenSteps(parent, message);
      return;
    }
    const report = reportIn(message);
    if (report !== null) this.reports.set(tool, report);
    const steps = stepsIn(message);
    if (!moved(steps)) return;
    this.update(tool, (part) => stepped(part, steps));
    if (this.background.has(tool)) this.changed();
  }

  private wokenSteps(parent: string, message: unknown): void {
    const task = [...this.taskTools].find(([, latest]) => latest === parent)?.[0];
    if (task === undefined || !this.resumed(task)) return;
    const steps = stepsIn(message);
    if (!moved(steps)) return;
    this.woken.set(task, wokenAfter(this.woken.get(task), steps));
    this.changed();
  }

  private endedTool(message: TaskEnd): string | undefined {
    return this.workerTools.get(message.task_id) ?? message.tool_use_id ?? this.taskTools.get(message.task_id);
  }

  private ended(message: TaskEnd): WorkerEnd | null {
    this.spend(message);
    this.live.delete(message.task_id);
    this.woken.delete(message.task_id);
    const tool = this.endedTool(message);
    if (tool === undefined || !this.background.delete(tool)) return { task: message.task_id, revised: null };
    this.changed();
    const placed = this.placedTools.get(tool);
    if (message.status === 'stopped' || placed === undefined) return { task: message.task_id, revised: null };
    const ok = message.status === 'completed';
    const result = (ok ? this.reports.get(tool) : undefined) ?? clip(message.summary, TOOL_TEXT_MAX);
    const part = this.update(tool, (current) => ({ ...current, result, ok }));
    const revised = part !== null && placed.parts.closed ? { owner: placed.parts.owner, n: placed.n, part } : null;
    return { task: message.task_id, revised };
  }
}
