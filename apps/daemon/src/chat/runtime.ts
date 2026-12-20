import { errMsg, log } from '@metro-labs/core/log';
import type { CodexSetup } from '@metro-labs/core/runner-link';
import { codexThreadOf } from '@metro-labs/core/session-paths';
import type { ChatRuntime, ChatSide } from './process.js';
import { turnLine, type TurnInput } from './queue.js';
import type { ChatRunnerDeps, ChatRunnerSide } from './runner-deps.js';

export interface ChatPlace {
  side: ChatSide;
  runtime: ChatRuntime;
  codex: CodexSetup | null;
}

const BOX: ChatPlace = { side: 'box', runtime: 'claude', codex: null };

export function placeOf(runner: ChatRunnerSide | undefined, input: TurnInput | undefined): ChatPlace {
  const codex = input === undefined || runner === undefined ? null : runner.takes(input);
  return codex === null ? BOX : { side: 'runner', runtime: 'codex', codex };
}

const runtimeOf = (session: string): ChatRuntime => (codexThreadOf(session) === null ? 'claude' : 'codex');

type Line = Record<string, unknown>;

export function firstLine(history: ChatRunnerDeps['history'], input: TurnInput, kept: string | null, runtime: ChatRuntime, stream: string): Line | Promise<Line> {
  const same = kept === null || runtimeOf(kept) === runtime;
  const line = { ...turnLine(input, same ? kept : null), stream };
  if (kept === null || (same && runtime === 'claude') || history === undefined) return line;
  if (!same) log.info({ chat: input.chat, runtime }, 'chat: this chat moved between Claude Code and Codex, so a new session starts from its visible messages');
  return history(input.chat, input.id).then(
    (items) => (items.length === 0 ? line : { ...line, history: items }),
    (err: unknown) => {
      log.warn({ err: errMsg(err), chat: input.chat }, "chat: Metro could not read this chat's earlier messages, so a new session would start without them");
      return line;
    },
  );
}
