import { chatModelText } from '@metro-labs/core/chat';
import { errMsg, log } from '@metro-labs/core/log';
import { AGY_RUNTIME, type RuntimeSetup } from '@metro-labs/core/runner-link';
import { agySessionOf, codexThreadOf } from '@metro-labs/core/session-paths';
import type { ChatRuntime, ChatSide } from './process.js';
import { turnLine, type TurnInput } from './queue.js';
import type { ChatRunnerDeps, ChatRunnerSide } from './runner-deps.js';

export interface ChatPlace {
  side: ChatSide;
  runtime: ChatRuntime;
  setup: RuntimeSetup | null;
  bound: string | null;
}

const BOX: ChatPlace = { side: 'box', runtime: 'claude', setup: null, bound: null };

export function placeOf(runner: ChatRunnerSide | undefined, input: TurnInput | undefined): ChatPlace {
  const setup = input === undefined || runner === undefined ? null : runner.takes(input);
  if (setup === null) return BOX;
  return { side: 'runner', runtime: setup.name, setup, bound: setup.name === AGY_RUNTIME ? chatModelText(setup.pick) : null };
}

function runtimeOf(session: string): ChatRuntime {
  if (codexThreadOf(session) !== null) return 'codex';
  return agySessionOf(session) === null ? 'claude' : 'agy';
}

type Line = Record<string, unknown>;

export function firstLine(history: ChatRunnerDeps['history'], input: TurnInput, kept: string | null, runtime: ChatRuntime, stream: string): Line | Promise<Line> {
  const same = kept === null || runtimeOf(kept) === runtime;
  const line = { ...turnLine(input, same ? kept : null), stream };
  if (kept === null || (same && runtime === 'claude') || history === undefined) return line;
  if (!same) log.info({ chat: input.chat, runtime }, 'chat: this chat moved to another runtime (Claude Code, Codex or agy), so a new session starts from its visible messages');
  return history(input.chat, input.id).then(
    (items) => (items.length === 0 ? line : { ...line, history: items }),
    (err: unknown) => {
      log.warn({ err: errMsg(err), chat: input.chat }, "chat: Metro could not read this chat's earlier messages, so a new session would start without them");
      return line;
    },
  );
}

const USAGE_TEXT_MAX = 100;

const count = (value: unknown): number => (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : 0);

export function noteUsage(chat: string, value: Line): void {
  const model = typeof value.model === 'string' ? value.model.slice(0, USAGE_TEXT_MAX) : null;
  const turn = typeof value.r === 'string' ? value.r.slice(0, USAGE_TEXT_MAX) : null;
  log.info({ chat, turn, model, input: count(value.input), output: count(value.output), cached: count(value.cached), thought: count(value.thought), total: count(value.total) }, 'chat: agy answered a turn');
}
