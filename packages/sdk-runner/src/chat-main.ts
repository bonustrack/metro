import { createInterface } from 'node:readline';
import { CHAT_QUEUE_MAX } from '@metro-labs/core/chat';
import { chatAnswersOf } from '@metro-labs/core/chat-question';
import { jobEndOf } from '@metro-labs/core/chat-job';
import { isRecord } from '@metro-labs/core/is-record';
import { errMsg, log } from '@metro-labs/core/log';
import { exitFlushed, writeOut } from './chat-out.js';
import { requestOf, turnOf, type ChatRequest } from './chat-request.js';
import { singleReply } from './chat-lines.js';
import { ChatSession } from './chat-session.js';
import { runnerConfig } from './config.js';

const LINE_MAX = CHAT_QUEUE_MAX * 256 * 1024;
const NOTE_MAX = 500;

function parsed(line: string): Record<string, unknown> | null {
  if (line.length > LINE_MAX) return null;
  try {
    const value: unknown = JSON.parse(line);
    return isRecord(value) ? value : null;
  } catch {
    return null;
  }
}

let session: ChatSession | null = null;
let started = false;

function start(request: ChatRequest): void {
  started = true;
  const live = request.id !== null;
  const made: ChatSession = new ChatSession(live ? writeOut : singleReply(writeOut, () => { made.end(); }));
  session = made;
  if (request.id !== null) writeOut({ t: 'took', r: request.id });
  Promise.resolve()
    .then(() => made.run(runnerConfig(), request, live))
    .catch((err: unknown) => {
      log.error({ err: errMsg(err) }, 'chat: the session could not run');
      writeOut({ t: 'done', ...(live ? { r: request.id } : {}), state: 'error', error: 'The agent could not start this reply.' });
    })
    .finally(() => {
      exitFlushed(0);
    });
}

const noteOf = (value: unknown): string | null => (typeof value === 'string' && value.trim() !== '' ? value.slice(0, NOTE_MAX) : null);

const CONTROLS: Record<string, (live: ChatSession, input: Record<string, unknown>) => void> = {
  turn: (live, input) => {
    const request = turnOf(input);
    if (request !== null && live.turn(request)) writeOut({ t: 'took', r: request.id });
  },
  stop: (live) => { live.stop(); },
  now: (live, input) => {
    if (typeof input.id === 'string') live.now(input.id);
  },
  drop: (live, input) => {
    if (typeof input.id === 'string') writeOut({ t: 'dropped', r: input.id, ok: live.drop(input.id) });
  },
  'stop-workers': (live) => { live.stopWorkers(); },
  'stop-worker': (live, input) => {
    if (typeof input.id === 'string') live.stopWorker(input.id);
  },
  end: (live, input) => { live.end(noteOf(input.note)); },
  answer: (live, input) => {
    if (typeof input.id === 'string' && typeof input.allow === 'boolean') live.answer(input.id, input.allow, chatAnswersOf(input.answers));
  },
  tags: (live, input) => {
    if (typeof input.id === 'string') live.tags.answer(input.id, input);
  },
  job: (live, input) => {
    const end = jobEndOf(input);
    if (end !== null) live.job(end);
  },
};

function control(input: Record<string, unknown> | null): void {
  const step = typeof input?.t === 'string' ? CONTROLS[input.t] : undefined;
  if (session !== null && input !== null && step !== undefined) step(session, input);
}

const ending = (): void => {
  session?.end();
};

const lines = createInterface({ input: process.stdin, crlfDelay: Infinity });
lines.on('line', (line) => {
  const input = parsed(line);
  if (started) {
    control(input);
    return;
  }
  const request = requestOf(input);
  if (request === null) {
    started = true;
    writeOut({ t: 'done', state: 'error', error: 'Metro sent no message to answer.' });
    exitFlushed(2);
    return;
  }
  start(request);
});
lines.on('close', ending);
for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP'] as const) process.on(signal, ending);
