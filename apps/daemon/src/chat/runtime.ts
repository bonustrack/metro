import { chatModelText } from '@metro-labs/core/chat';
import { errMsg, log } from '@metro-labs/core/log';
import { AGY_RUNTIME, type RuntimeSetup } from '@metro-labs/core/runner-link';
import { sessionRuntimeOf } from '@metro-labs/core/session-paths';
import { ApiError } from '@metro-labs/http/api-error';
import type { ChatProcess } from './process.js';
import type { ChatRuntime, ChatSide } from './process.js';
import { turnLine, type TurnInput } from './queue.js';
import type { ChatHistory, ChatRunnerSide } from './runner-deps.js';
import type { ChatStart } from './sessions.js';
import { NO_EARLIER } from './turn-limits.js';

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

type Line = Record<string, unknown>;

const countOf = (value: unknown): number => (typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : 0);

function withEarlier(input: TurnInput, start: ChatStart, stream: string, found: Line, moved: boolean): Line {
  const missed = Array.isArray(found.missed) ? found.missed : null;
  const resume = moved && missed === null ? null : start.resume;
  const history = Array.isArray(found.history) ? found.history : [];
  return {
    ...turnLine(input, resume),
    stream,
    ...(history.length === 0 ? {} : { history, older: countOf(found.older) }),
    ...(moved && resume !== null && missed !== null && missed.length > 0 ? { missed, missedOlder: countOf(found.missedOlder) } : {}),
  };
}

export const beforeOf = (input: TurnInput): string => input.goOn?.after ?? input.run?.after ?? input.id;

export function firstLine(history: ChatHistory | undefined, input: TurnInput, start: ChatStart, runtime: ChatRuntime, stream: string): Line | Promise<Line> {
  if (input.ephemeral === true) {
    const earlier = input.history;
    return {
      ...turnLine(input, null),
      stream,
      ...(earlier === undefined || earlier === null ? {} : { history: earlier.entries, older: earlier.older }),
    };
  }
  const line = { ...turnLine(input, start.resume), stream };
  if (start.current === null || history === undefined) return line;
  const ask = { chat: input.chat, before: beforeOf(input) };
  if (sessionRuntimeOf(start.current) === runtime) {
    return history({ ...ask, from: null, patient: false }).then(
      (found) => withEarlier(input, start, stream, found, false),
      (err: unknown) => {
        log.warn({ err: errMsg(err), chat: input.chat }, "chat: Metro could not read this chat's earlier messages, so the session resumes without them beside it");
        return line;
      },
    );
  }
  log.info({ chat: input.chat, runtime, resumed: start.resume !== null }, 'chat: this chat moved to another runtime (Claude Code, Codex or agy), so its own earlier session there resumes with the messages it missed, or a new one starts from every visible message');
  return history({ ...ask, from: start.from, patient: true }).then(
    (found) => withEarlier(input, start, stream, found, true),
    (err: unknown) => {
      log.warn({ err: errMsg(err), chat: input.chat }, "chat: Metro could not read this chat's earlier messages, so the agent does not answer rather than answer without them");
      throw new ApiError(NO_EARLIER, 503);
    },
  );
}

const USAGE_TEXT_MAX = 100;

const count = (value: unknown): number => (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : 0);

export function noteUsage({ chat, ephemeral }: Pick<ChatProcess, 'chat' | 'ephemeral'>, value: Line): void {
  if (ephemeral) return;
  const model = typeof value.model === 'string' ? value.model.slice(0, USAGE_TEXT_MAX) : null;
  const turn = typeof value.r === 'string' ? value.r.slice(0, USAGE_TEXT_MAX) : null;
  log.info({ chat, turn, model, input: count(value.input), output: count(value.output), cached: count(value.cached), thought: count(value.thought), total: count(value.total) }, 'chat: agy answered a turn');
}
