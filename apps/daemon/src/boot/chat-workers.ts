import { join } from 'node:path';
import { EFFORT_DEFAULTS } from '@metro-labs/core/effort';
import type { ChatEffort } from '@metro-labs/core/chat';
import { ApiError } from '@metro-labs/http/api-error';
import { agentsDir } from '../agents/files.js';
import type { RunnerSpawner } from '../chat/runner-spawner.js';
import { signalChatTurn } from '../claude/chat-process.js';
import type { ChatTurns } from '../chat/turns.js';
import { runsInRunner, WorkerPool } from '../chat/worker-pool.js';
import { postChatWorker } from '../connectors/chat-reply.js';
import { effectiveSetup } from '../gateway/effective.js';
import { workerOptions, workerStart } from '../gateway/worker-catalog.js';
import { noteChatCall, setStreamAskers } from '../mcp-server/chat-askers.js';
import { setWorkerToolsHost } from '../mcp/worker-tools.js';

const NO_RUNNER = 'This agent has no runner, and Gemini and ChatGPT workers run there. Ask an admin of the organization for one.';
const NOT_THERE = 'This model does not run as a Metro worker yet.';
const NO_TURN = 'Metro cannot tell which message this worker is for. Start it while you answer a message.';

function workerEffort(): ChatEffort | null {
  const effort = effectiveSetup().effort?.helpers ?? EFFORT_DEFAULTS.helpers;
  return effort === 'asked' ? null : effort;
}

export function chatWorkerPool(turns: () => ChatTurns, runner: RunnerSpawner): WorkerPool {
  return new WorkerPool({
    file: join(agentsDir(), 'chat-workers.json'),
    spawn: (runtime) => runner.spawn({ runtime }),
    signal: signalChatTurn,
    asked: noteChatCall,
    effort: workerEffort,
    show: (chat, workers) => { turns().pooled(chat, workers); },
    report: (input) => turns().report(input),
    save: (saved) => postChatWorker(saved),
    now: () => Date.now(),
  });
}

export function installWorkers(turns: ChatTurns, pool: WorkerPool, runner: RunnerSpawner): void {
  setStreamAskers((stream) => [...turns.askersOfStream(stream), ...pool.askersOfStream(stream)]);
  setWorkerToolsHost({
    chatOf: (stream) => {
      const chat = turns.chatOfStream(stream);
      return chat === null || turns.isEphemeral(chat) ? null : chat;
    },
    options: ({ chat, by }, query, offset) => {
      if (!runner.configured()) throw new ApiError(NO_RUNNER, 409);
      return workerOptions(chat, by, query, offset);
    },
    start: async ({ chat, by, stream }, { title, task, model }) => {
      if (!runner.configured()) throw new ApiError(NO_RUNNER, 409);
      const after = turns.videoTurn(stream)?.after;
      const start = await workerStart(chat, by, model);
      if (!runsInRunner(start)) throw new ApiError(NOT_THERE, 409);
      if (after === undefined) throw new ApiError(NO_TURN, 409);
      return { id: pool.start({ chat, author: by, after, title, task, start }), choice: start.choice };
    },
    stop: (chat, worker) => pool.stopQuietly(chat, worker),
  });
}
