import { createHash, timingSafeEqual } from 'node:crypto';
import { errMsg, log } from '@metro-labs/core/log';
import { RUNNER_PATH, type RunnerSetup } from '@metro-labs/core/runner-link';
import { AgyLogin } from './agy-login.js';
import { isLoginPath, loginResponse } from './login-routes.js';
import { RunnerProcess, type SignalChat, type StartChat } from './runner-process.js';
import { RUNTIME_VARS, runtimeEnv } from './runtime-env.js';

const PAYLOAD_MAX = 16 * 1024 * 1024;
const LOGIN_IDLE_S = 90;
const PER_PROCESS: readonly string[] = ['METRO_RUNNER_MODEL', 'METRO_RUNNER_ROUTE_MODELS', 'METRO_RUNNER_PERMISSION_MODE', 'METRO_RUNNER_PROMPT', 'METRO_RUNNER_AGENTS_FILE', ...RUNTIME_VARS];

export function setupEnv(base: NodeJS.ProcessEnv, setup: RunnerSetup, agentsFile: string | null = null): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = Object.fromEntries(Object.entries(base).filter(([name]) => !PER_PROCESS.includes(name)));
  return {
    ...env,
    ...setup.env,
    ...(agentsFile === null ? {} : { METRO_RUNNER_AGENTS_FILE: agentsFile }),
    METRO_RUNNER_PERMISSION_MODE: setup.mode,
    ...(setup.model === null ? {} : { METRO_RUNNER_MODEL: setup.model }),
    ...(setup.models.length === 0 ? {} : { METRO_RUNNER_ROUTE_MODELS: JSON.stringify(setup.models) }),
    ...(setup.prompt === null ? {} : { METRO_RUNNER_PROMPT: setup.prompt }),
    ...runtimeEnv(setup),
  };
}

export interface RunnerServiceOptions {
  port: number;
  hostname: string;
  key: string;
  start: StartChat;
  signal: SignalChat;
  transcripts: string;
  login?: AgyLogin;
}

interface Held {
  proc: RunnerProcess | null;
}

const digest = (text: string): Buffer => createHash('sha256').update(text).digest();

export function keyMatches(header: string | null, key: string): boolean {
  const given = header?.startsWith('Bearer ') === true ? header.slice(7) : '';
  return given !== '' && timingSafeEqual(digest(given), digest(key));
}

export interface RunnerService {
  port: number;
  live: () => number;
  stop: () => Promise<void>;
}

export function startRunnerService(opts: RunnerServiceOptions): RunnerService {
  let live = 0;
  const login = opts.login ?? new AgyLogin(process.env, opts.key);
  const server = Bun.serve<Held>({
    port: opts.port,
    hostname: opts.hostname,
    fetch(req, srv) {
      const { pathname } = new URL(req.url);
      if (pathname === '/health') return new Response('ok');
      if (isLoginPath(pathname)) {
        if (!keyMatches(req.headers.get('authorization'), opts.key)) return Response.json({ error: 'unauthorized' }, { status: 401 });
        srv.timeout(req, LOGIN_IDLE_S);
        return loginResponse(req, pathname, login);
      }
      if (pathname !== RUNNER_PATH) return new Response('not found', { status: 404 });
      if (!keyMatches(req.headers.get('authorization'), opts.key)) return new Response('unauthorized', { status: 401 });
      return srv.upgrade(req, { data: { proc: null } }) ? undefined : new Response('a WebSocket upgrade is needed', { status: 426 });
    },
    websocket: {
      maxPayloadLength: PAYLOAD_MAX,
      open(ws) {
        live += 1;
        ws.data.proc = new RunnerProcess({ send: (text) => { ws.send(text); }, close: (code, reason) => { ws.close(code, reason); } }, opts.start, opts.signal, opts.transcripts);
      },
      message(ws, message) {
        try {
          ws.data.proc?.message(typeof message === 'string' ? message : message.toString('utf8'));
        } catch (err) {
          log.warn({ err: errMsg(err) }, 'runner: a message from Metro could not be passed to its chat process');
        }
      },
      close(ws) {
        live -= 1;
        ws.data.proc?.closed();
      },
    },
  });
  return {
    port: server.port ?? opts.port,
    live: () => live,
    stop: () => {
      login.stop();
      return server.stop(true);
    },
  };
}
