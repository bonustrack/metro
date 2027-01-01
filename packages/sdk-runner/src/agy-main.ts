import { spawn } from 'node:child_process';
import { homedir } from 'node:os';
import { createInterface } from 'node:readline';
import { CHAT_QUEUE_MAX } from '@metro-labs/core/chat';
import { isRecord } from '@metro-labs/core/is-record';
import { errMsg, log } from '@metro-labs/core/log';
import { agyBin, agyChatEnv, geminiGatewayUrl } from './agy-env.js';
import { openLoopback, type Loopback } from './agy-loopback.js';
import { AGY_AGENT } from './agy-files.js';
import { AgySession, type AgyConfig } from './agy-session.js';
import { exitFlushed, writeOut } from './chat-out.js';
import { requestOf, turnOf, type ChatRequest } from './chat-request.js';
import { singleReply } from './chat-lines.js';
import { runnerConfig } from './config.js';
import { effortOf, PICK_VAR, pickOf } from './runtime-env.js';

const LINE_MAX = CHAT_QUEUE_MAX * 256 * 1024;
const AGY_ARGS = ['acp', '--agent', AGY_AGENT, '--disable-telemetry'];

function parsed(line: string): Record<string, unknown> | null {
  if (line.length > LINE_MAX) return null;
  try {
    const value: unknown = JSON.parse(line);
    return isRecord(value) ? value : null;
  } catch {
    return null;
  }
}

function agyConfig(env: NodeJS.ProcessEnv): AgyConfig {
  const pick = pickOf(env);
  if (pick === null) throw new Error(`${PICK_VAR} is not set; the runner starts this process for a Gemini chat`);
  return { ...runnerConfig(env), pick, effort: effortOf(env), home: env.HOME ?? homedir() };
}

let session: AgySession | null = null;
let started = false;

function refuse(request: ChatRequest, err: unknown): void {
  log.error({ err: errMsg(err) }, 'agy: the chat session could not start');
  writeOut({ t: 'done', ...(request.id === null ? {} : { r: request.id }), state: 'error', error: 'The agent could not start this reply.' });
  exitFlushed(2);
}

function start(request: ChatRequest): void {
  started = true;
  let cfg: AgyConfig;
  try {
    cfg = agyConfig(process.env);
  } catch (err) {
    refuse(request, err);
    return;
  }
  const live = request.id !== null;
  let loop: Loopback | null = null;
  const made: AgySession = new AgySession(live ? writeOut : singleReply(writeOut, () => { made.end(); }), cfg, {
    start: (cwd, secret) => {
      loop ??= openLoopback(geminiGatewayUrl(process.env, request.chat, cfg.pick));
      return spawn(agyBin(process.env), AGY_ARGS, { cwd, env: agyChatEnv(process.env, cfg.key, loop.url, secret) });
    },
  });
  session = made;
  if (request.id !== null) writeOut({ t: 'took', r: request.id });
  Promise.resolve()
    .then(() => made.run(request))
    .catch((err: unknown) => {
      log.error({ err: errMsg(err) }, 'agy: the chat session could not run');
      writeOut({ t: 'done', ...(live ? { r: request.id } : {}), state: 'error', error: 'The agent could not start this reply.' });
    })
    .finally(() => {
      loop?.close();
      exitFlushed(0);
    });
}

const CONTROLS: Record<string, (live: AgySession, input: Record<string, unknown>) => void> = {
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
  end: (live) => { live.end(); },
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
