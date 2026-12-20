import { errMsg, log } from '@metro-labs/core/log';

const LOOPBACK = '127.0.0.1';
const PASSED: readonly string[] = ['authorization', 'content-type', 'accept'];
const NOT_HERE = "metro: agy reaches only its chat's Gemini address through this relay.";
const UNREACHABLE = "metro: the agent's daemon could not be reached. Try again in a moment.";

export interface Loopback {
  url: string;
  close: () => void;
}

const googleError = (code: number, status: string, message: string): Response => Response.json({ error: { code, message, status } }, { status: code });

function headersOf(req: Request): Headers {
  const headers = new Headers();
  for (const name of PASSED) {
    const value = req.headers.get(name);
    if (value !== null) headers.set(name, value);
  }
  return headers;
}

async function relay(req: Request, upstream: URL, prefix: string): Promise<Response> {
  const url = new URL(req.url);
  if (url.pathname !== prefix && !url.pathname.startsWith(`${prefix}/`)) return googleError(404, 'NOT_FOUND', NOT_HERE);
  const body = req.method === 'GET' || req.method === 'HEAD' ? undefined : await req.arrayBuffer();
  try {
    const res = await fetch(`${upstream.origin}${url.pathname}${url.search}`, { method: req.method, headers: headersOf(req), body, redirect: 'manual', signal: req.signal });
    return new Response(res.body, { status: res.status, headers: { 'content-type': res.headers.get('content-type') ?? 'application/json' } });
  } catch (err) {
    log.warn({ err: errMsg(err) }, "agy: a model call could not reach the agent's daemon");
    return googleError(502, 'UNAVAILABLE', UNREACHABLE);
  }
}

export function openLoopback(target: string): Loopback {
  const upstream = new URL(target);
  const prefix = upstream.pathname.replace(/\/+$/, '');
  const server = Bun.serve({ hostname: LOOPBACK, port: 0, idleTimeout: 0, fetch: (req) => relay(req, upstream, prefix) });
  return {
    url: `http://${LOOPBACK}:${String(server.port)}${prefix}`,
    close: () => {
      server.stop(true).catch((err: unknown) => {
        log.warn({ err: errMsg(err) }, 'agy: the model relay did not close cleanly');
      });
    },
  };
}
