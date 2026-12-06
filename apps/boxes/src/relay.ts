export interface Env {
  BOX_TAILNET?: string;
}

const LABEL = /^metro-[a-z0-9]{6}$/;
const FUNNEL_PORTS = new Set(['8443', '10000']);
const NOT_FORWARDED = new Set([
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'proxy-connection',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
  'cookie',
  'host',
  'forwarded',
  'x-forwarded-for',
  'x-forwarded-host',
  'x-forwarded-proto',
  'x-real-ip',
  'true-client-ip',
]);
const NO_BODY = new Set([204, 205, 304]);
const PAGE_ORIGIN = /^(?:https:\/\/(?:metro\.box|(?:[a-z0-9-]+--)?metro-ui\.netlify\.app)|https?:\/\/(?:localhost|127\.0\.0\.1)(?::\d{1,5})?)$/;
const UNREACHABLE = JSON.stringify({ error: 'the server did not answer' });

export function isBoxHost(segment: string, tailnet: string): boolean {
  const [name = '', port, ...extra] = segment.split(':');
  const dot = name.indexOf('.');
  if (tailnet === '' || extra.length > 0 || dot < 0) return false;
  return (port === undefined || FUNNEL_PORTS.has(port)) && LABEL.test(name.slice(0, dot)) && name.slice(dot + 1) === tailnet;
}

export function boxTarget(url: URL, tailnet: string): string | null {
  const slash = url.pathname.indexOf('/', 1);
  const host = slash < 0 ? url.pathname.slice(1) : url.pathname.slice(1, slash);
  if (!isBoxHost(host, tailnet)) return null;
  const target = `https://${host}${slash < 0 ? '/' : url.pathname.slice(slash)}${url.search}`;
  return new URL(target).host === host ? target : null;
}

export function forwardedHeaders(incoming: Headers): Headers {
  const headers = new Headers();
  incoming.forEach((value, name) => {
    if (!NOT_FORWARDED.has(name) && !name.startsWith('cf-')) headers.append(name, value);
  });
  if (incoming.get('upgrade')?.toLowerCase() === 'websocket') headers.set('upgrade', 'websocket');
  return headers;
}

export function answerHeaders(upstream: Headers): Headers {
  const headers = new Headers(upstream);
  headers.delete('set-cookie');
  headers.set('x-content-type-options', 'nosniff');
  headers.append('content-security-policy', 'sandbox');
  return headers;
}

function unreachable(origin: string | null): Response {
  const headers = new Headers({
    'content-type': 'application/json',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    'content-security-policy': 'sandbox',
    vary: 'Origin',
  });
  if (origin !== null && PAGE_ORIGIN.test(origin)) headers.set('access-control-allow-origin', origin);
  return new Response(UNREACHABLE, { status: 503, headers });
}

const withoutBody = (method: string): boolean => method === 'GET' || method === 'HEAD';

export async function handleRelay(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  if (url.pathname === '/health') return Response.json({ status: 'ok' });
  const target = boxTarget(url, env.BOX_TAILNET ?? '');
  if (target === null) return new Response(null, { status: 404 });
  let upstream: Response;
  try {
    upstream = await fetch(target, {
      method: request.method,
      headers: forwardedHeaders(request.headers),
      body: withoutBody(request.method) ? null : request.body,
      redirect: 'manual',
      cache: 'no-store',
    });
  } catch {
    return unreachable(request.headers.get('origin'));
  }
  if (upstream.status === 101) return upstream;
  const body = NO_BODY.has(upstream.status) || request.method === 'HEAD' ? null : upstream.body;
  return new Response(body, { status: upstream.status, statusText: upstream.statusText, headers: answerHeaders(upstream.headers) });
}
