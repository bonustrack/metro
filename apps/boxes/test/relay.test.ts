import { afterEach, describe, expect, test } from 'bun:test';
import { forwardedHeaders, handleRelay, isBoxHost } from '../src/relay.ts';

const RELAY = 'https://boxes.metro.box';
const TAILNET = 'tail17c4f8.ts.net';
const ENV = { BOX_TAILNET: TAILNET };
const BOX = `metro-k3x9p2.${TAILNET}`;

interface Sent {
  url: string;
  init: RequestInit;
}

const realFetch = globalThis.fetch;
let sent: Sent[] = [];

function upstream(answer: (url: string, init: RequestInit) => Promise<Response>): void {
  sent = [];
  globalThis.fetch = Object.assign(
    (input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> => {
      const url = input instanceof Request ? input.url : String(input);
      sent.push({ url, init });
      return answer(url, init);
    },
    { preconnect: realFetch.preconnect },
  );
}

const answering = (response: () => Response): void => {
  upstream(() => Promise.resolve(response()));
};

afterEach(() => {
  globalThis.fetch = realFetch;
});

const relay = (path: string, init: RequestInit = {}, env = ENV): Promise<Response> => handleRelay(new Request(`${RELAY}${path}`, init), env);

const sentHeaders = (): Headers => new Headers(sent[0]?.init.headers);

describe('which hosts the relay forwards to', () => {
  test('a Metro box on the tailnet, bare or on a Funnel port', async () => {
    for (const host of [BOX, `${BOX}:8443`, `${BOX}:10000`, `metro-000000.${TAILNET}`]) {
      answering(() => Response.json({ mode: 'local' }));
      const response = await relay(`/${host}/api/mode`);
      expect(response.status).toBe(200);
      expect(sent.map((s) => s.url)).toEqual([`https://${host}/api/mode`]);
    }
  });

  test('anything else is a flat 404 that reaches nothing', async () => {
    const refused = [
      '/', '/health/x', '/api/mode',
      `/metro-k3x9p2.tail99999.ts.net/api/mode`,
      `/metro-k3x9p.${TAILNET}/api/mode`,
      `/metro-k3x9p22.${TAILNET}/api/mode`,
      `/metro-k3x_p2.${TAILNET}/api/mode`,
      `/box-k3x9p2.${TAILNET}/api/mode`,
      `/x.${BOX}/api/mode`,
      `/metro-k3x9p2.x.${TAILNET}/api/mode`,
      `/${BOX}.evil.example/api/mode`,
      `/${BOX}:443/api/mode`, `/${BOX}:80/api/mode`, `/${BOX}:8420/api/mode`, `/${BOX}:/api/mode`, `/${BOX}:8443:1/api/mode`, `/${BOX}:08443/api/mode`,
      `/METRO-K3X9P2.${TAILNET}/api/mode`, `/metro-k3x9p2.TAIL17C4F8.ts.net/api/mode`,
      `/user@${BOX}/api/mode`, `/${BOX}@evil.example/api/mode`, `/user:pass@${BOX}/api/mode`,
      `/%6detro-k3x9p2.${TAILNET}/api/mode`, `/metro-k3x9p2.tail17c4f8%2ets.net/api/mode`, `/${BOX}%2f..%2fevil.example/api/mode`, `/${BOX}%2Fapi/mode`,
      `/${BOX}/../evil.example/api/mode`, `/${BOX}/%2e%2e/evil.example/api/mode`, `/${BOX}/.%2E/evil.example`, `/x/../evil.example/api/mode`,
      '/api.metro.box/api/mode', '/127.0.0.1:8420/api/mode', '/localhost/api/mode', '/evil.example/api/mode',
    ];
    upstream(() => Promise.reject(new Error('nothing may be fetched')));
    for (const path of refused) {
      const response = await relay(path);
      expect({ path, status: response.status, body: await response.text() }).toEqual({ path, status: 404, body: '' });
    }
    expect(sent).toEqual([]);
  });

  test('a Worker without its tailnet setting forwards nothing', async () => {
    upstream(() => Promise.reject(new Error('nothing may be fetched')));
    expect((await relay(`/${BOX}/api/mode`, {}, {})).status).toBe(404);
    expect((await relay(`/${BOX}/api/mode`, {}, { BOX_TAILNET: '' })).status).toBe(404);
    expect(sent).toEqual([]);
    expect(isBoxHost(`metro-k3x9p2.`, '')).toBe(false);
  });

  test('a path after the host never moves the host', async () => {
    answering(() => new Response('ok'));
    await relay(`/${BOX}//evil.example/api/mode`);
    await relay(`/${BOX}/@evil.example/api/mode`);
    expect(sent.map((s) => new URL(s.url).host)).toEqual([BOX, BOX]);
    expect(sent[0]?.url).toBe(`https://${BOX}//evil.example/api/mode`);
  });
});

describe('what reaches the box', () => {
  test('the method, the path after the host, the query and its encoding', async () => {
    answering(() => new Response('ok'));
    await relay(`/${BOX}/api/chat/files/a%2Fb/c%20d.png?token=t%2B1&x=1`);
    await relay(`/${BOX}?only=query`);
    await relay(`/${BOX}`, { method: 'DELETE' });
    expect(sent.map((s) => [s.init.method, s.url])).toEqual([
      ['GET', `https://${BOX}/api/chat/files/a%2Fb/c%20d.png?token=t%2B1&x=1`],
      ['GET', `https://${BOX}/?only=query`],
      ['DELETE', `https://${BOX}/`],
    ]);
  });

  test('never follows a redirect and never uses the cache', async () => {
    answering(() => new Response(null, { status: 302, headers: { location: '/elsewhere' } }));
    const response = await relay(`/${BOX}/api/mode`);
    expect(response.status).toBe(302);
    expect(response.headers.get('location')).toBe('/elsewhere');
    expect(sent[0]?.init.redirect).toBe('manual');
    expect(sent[0]?.init.cache).toBe('no-store');
  });

  test('the page headers, without cookies, the host, Cloudflare headers or the caller address', async () => {
    answering(() => new Response('ok'));
    await relay(`/${BOX}/api/agents`, {
      headers: {
        authorization: 'Bearer page-token',
        'content-type': 'application/json',
        origin: 'https://metro.box',
        'x-metro-chat-ticket': 'ticket',
        accept: 'application/json',
        cookie: 'session=secret',
        host: 'boxes.metro.box',
        'cf-connecting-ip': '203.0.113.7',
        'cf-ray': 'ray',
        'cf-ipcountry': 'CH',
        'x-forwarded-for': '203.0.113.7',
        'x-forwarded-proto': 'https',
        'x-real-ip': '203.0.113.7',
        'true-client-ip': '203.0.113.7',
        forwarded: 'for=203.0.113.7',
      },
    });
    expect(Object.fromEntries(sentHeaders())).toEqual({
      authorization: 'Bearer page-token',
      'content-type': 'application/json',
      origin: 'https://metro.box',
      'x-metro-chat-ticket': 'ticket',
      accept: 'application/json',
    });
  });

  test('hop-by-hop headers stay here, except the WebSocket upgrade', () => {
    const hops = {
      connection: 'keep-alive, x-secret',
      'keep-alive': 'timeout=5',
      te: 'trailers',
      trailer: 'x',
      'transfer-encoding': 'chunked',
      'proxy-authorization': 'Basic x',
      'proxy-authenticate': 'Basic',
      'proxy-connection': 'keep-alive',
      upgrade: 'h2c',
      'x-metro-key': 'kept',
    };
    expect(Object.fromEntries(forwardedHeaders(new Headers(hops)))).toEqual({ 'x-metro-key': 'kept' });
    const socket = forwardedHeaders(new Headers({ connection: 'Upgrade', upgrade: 'WebSocket', 'sec-websocket-protocol': 'tty', origin: 'https://metro.box' }));
    expect(Object.fromEntries(socket)).toEqual({ upgrade: 'websocket', 'sec-websocket-protocol': 'tty', origin: 'https://metro.box' });
  });

  test('a WebSocket upgrade goes to the box and its 101 answer comes back as it is', async () => {
    const switched = Object.defineProperty(new Response(null), 'status', { value: 101 });
    answering(() => switched);
    const response = await relay(`/${BOX}/api/terminal/ticket123`, { headers: { upgrade: 'websocket', connection: 'Upgrade', origin: 'https://metro.box' } });
    expect(response).toBe(switched);
    expect(sent[0]?.url).toBe(`https://${BOX}/api/terminal/ticket123`);
    expect(sentHeaders().get('upgrade')).toBe('websocket');
    expect(sentHeaders().get('connection')).toBeNull();
  });

  test('a body is streamed to the box, and a GET sends none', async () => {
    answering(() => new Response('ok'));
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('part one,'));
        controller.enqueue(new TextEncoder().encode('part two'));
        controller.close();
      },
    });
    await relay(`/${BOX}/api/chat/files/m/f`, { method: 'PUT', body: stream, headers: { 'content-type': 'application/octet-stream' } });
    const body = sent[0]?.init.body;
    expect(body).toBeInstanceOf(ReadableStream);
    expect(await new Response(body).text()).toBe('part one,part two');
    await relay(`/${BOX}/api/mode`);
    expect(sent[1]?.init.body).toBeNull();
  });

  test('a preflight is the box’s to answer', async () => {
    answering(() => new Response(null, { status: 204, headers: { 'access-control-allow-origin': 'https://metro.box', 'access-control-allow-methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS', 'access-control-allow-headers': 'Authorization, Content-Type' } }));
    const response = await relay(`/${BOX}/api/agents`, { method: 'OPTIONS', headers: { origin: 'https://metro.box', 'access-control-request-method': 'POST', 'access-control-request-headers': 'authorization' } });
    expect(sent[0]?.init.method).toBe('OPTIONS');
    expect(sentHeaders().get('access-control-request-method')).toBe('POST');
    expect(response.status).toBe(204);
    expect(response.headers.get('access-control-allow-origin')).toBe('https://metro.box');
    expect(response.headers.get('access-control-allow-methods')).toBe('GET, POST, PUT, PATCH, DELETE, OPTIONS');
  });
});

describe('what comes back to the page', () => {
  test('the box status, headers and body, without cookies, never sniffed and never a page', async () => {
    answering(() => new Response(JSON.stringify({ error: 'metro is stopped', stopped: true }), {
      status: 503,
      statusText: 'Service Unavailable',
      headers: { 'content-type': 'application/json', 'access-control-allow-origin': 'https://metro.box', vary: 'Origin', 'set-cookie': 'a=b', 'content-security-policy': "default-src 'none'" },
    }));
    const response = await relay(`/${BOX}/api/agents`, { headers: { origin: 'https://metro.box' } });
    expect(response.status).toBe(503);
    expect(response.statusText).toBe('Service Unavailable');
    expect(await response.json()).toEqual({ error: 'metro is stopped', stopped: true });
    expect(response.headers.get('set-cookie')).toBeNull();
    expect(response.headers.get('access-control-allow-origin')).toBe('https://metro.box');
    expect(response.headers.get('vary')).toBe('Origin');
    expect(response.headers.get('x-content-type-options')).toBe('nosniff');
    expect(response.headers.get('content-security-policy')).toBe("default-src 'none', sandbox");
  });

  test('a box answer with no policy of its own gets the sandbox, and no body where none can be', async () => {
    answering(() => new Response(null, { status: 204 }));
    const empty = await relay(`/${BOX}/api/stop`, { method: 'POST' });
    expect(empty.status).toBe(204);
    expect(empty.body).toBeNull();
    expect(empty.headers.get('content-security-policy')).toBe('sandbox');
    answering(() => new Response('ignored', { headers: { 'content-length': '7' } }));
    const head = await relay(`/${BOX}/health`, { method: 'HEAD' });
    expect(head.body).toBeNull();
  });

  test('a stream is passed on as it comes, not buffered', async () => {
    let push: ReadableStreamDefaultController<Uint8Array> | undefined;
    const events = new ReadableStream<Uint8Array>({ start(controller) { push = controller; } });
    answering(() => new Response(events, { headers: { 'content-type': 'text/event-stream' } }));
    const response = await relay(`/${BOX}/api/run/events`);
    push?.enqueue(new TextEncoder().encode('data: one\n\n'));
    const reader = response.body?.getReader();
    const first = await reader?.read();
    expect(new TextDecoder().decode(first?.value)).toBe('data: one\n\n');
    push?.close();
    expect((await reader?.read())?.done).toBe(true);
  });

  test('a box that cannot be reached is a 503 the page can read, never a 502 or 504', async () => {
    upstream(() => Promise.reject(new TypeError('connect failed')));
    for (const origin of ['https://metro.box', 'https://metro-ui.netlify.app', 'https://deploy-preview-12--metro-ui.netlify.app', 'http://localhost:8081', 'http://127.0.0.1:8081', 'http://localhost']) {
      const response = await relay(`/${BOX}/api/mode`, { headers: { origin } });
      expect(response.status).toBe(503);
      expect(await response.json()).toEqual({ error: 'the server did not answer' });
      expect(response.headers.get('access-control-allow-origin')).toBe(origin);
      expect(response.headers.get('content-type')).toBe('application/json');
    }
    for (const origin of ['https://evil.example', 'https://metro.box.evil.example', 'http://metro.box', 'https://x.metro-ui.netlify.app', 'https://evil-metro-ui.netlify.app', 'null']) {
      const response = await relay(`/${BOX}/api/mode`, { headers: { origin } });
      expect(response.status).toBe(503);
      expect(response.headers.get('access-control-allow-origin')).toBeNull();
    }
    expect((await relay(`/${BOX}/api/mode`)).headers.get('access-control-allow-origin')).toBeNull();
  });

  test('the health check answers without any box', async () => {
    upstream(() => Promise.reject(new Error('nothing may be fetched')));
    const response = await relay('/health');
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: 'ok' });
    expect(sent).toEqual([]);
  });
});
