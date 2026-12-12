import { afterEach, describe, expect, spyOn, test } from 'bun:test';
import { allowedUpdates, forwardTargetOf, UpdateForwarder } from '../src/forward.ts';
import { handleUpdate } from '../src/updates.ts';

const SECRET = 'Pat_forward-secret_0123456789';
const PRIVATE_TEXT = 'Contract for Muller AG, call me at +41 79 000 00 00';
const CHAT_ID = -1001234567890;

const update = (n: number, text = `message ${String(n)}`): Record<string, unknown> => ({
  update_id: 900_000 + n,
  message: {
    message_id: n,
    date: 1_765_000_000 + n,
    chat: { id: CHAT_ID, type: 'supergroup', title: 'Anderra Clients' },
    from: { id: 77, first_name: 'Silvan', is_bot: false },
    text,
  },
});

async function until(check: () => boolean, ms = 3_000): Promise<void> {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error('timed out waiting');
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

interface Seen {
  body: string;
  secret: string | null;
  type: string | null;
  method: string;
}

let server: ReturnType<typeof Bun.serve> | null = null;
const realFetch = globalThis.fetch;
const gates: { open: boolean }[] = [];

afterEach(async () => {
  for (const gate of gates.splice(0)) gate.open = false;
  await server?.stop(true);
  server = null;
});

function receiver(answer: (n: number) => number, delayMs = 15): { url: string; seen: Seen[]; most: () => number; fetch: typeof fetch } {
  const gate = { open: true };
  gates.push(gate);
  const gated = (input: string | URL | Request, init?: RequestInit): Promise<Response> => (gate.open ? realFetch(input, init) : new Promise<Response>(() => undefined));
  const seen: Seen[] = [];
  let open = 0;
  let most = 0;
  server = Bun.serve({
    hostname: '127.0.0.1',
    port: 10_000 + Math.floor(Math.random() * 20_000),
    fetch: async (req) => {
      open += 1;
      most = Math.max(most, open);
      seen.push({ body: await req.text(), secret: req.headers.get('x-telegram-bot-api-secret-token'), type: req.headers.get('content-type'), method: req.method });
      await new Promise((resolve) => setTimeout(resolve, delayMs));
      open -= 1;
      return new Response('ok', { status: answer(seen.length) });
    },
  });
  return { url: `http://127.0.0.1:${String(server.port)}/webhook/pat`, seen, most: () => most, fetch: gated as typeof fetch };
}

const instantSleep = (pauses: number[]) => (ms: number): Promise<void> => {
  pauses.push(ms);
  return Promise.resolve();
};

describe('forwarding Telegram updates to the owner webhook', () => {
  test('each update arrives unchanged, with the Telegram webhook headers, in order, one request at a time', async () => {
    const rx = receiver(() => 200);
    const notes: string[] = [];
    const forwarder = new UpdateForwarder('tgPat000001', { url: rx.url, secret: SECRET }, { fetch: rx.fetch, note: (line) => notes.push(line) });
    const updates = [1, 2, 3, 4, 5].map((n) => update(n));
    for (const u of updates) forwarder.push(u);
    await until(() => rx.seen.length === updates.length);
    expect(rx.seen.map((s) => JSON.parse(s.body) as unknown)).toEqual(updates);
    expect(rx.seen.map((s) => s.body)).toEqual(updates.map((u) => JSON.stringify(u)));
    for (const s of rx.seen) {
      expect(s.method).toBe('POST');
      expect(s.secret).toBe(SECRET);
      expect(s.type).toBe('application/json');
    }
    expect(rx.most()).toBe(1);
    expect(notes).toEqual([]);
  });

  test('a failing receiver is retried with growing pauses until it answers, and nothing is skipped or reordered', async () => {
    const rx = receiver((n) => (n <= 3 ? 502 : 200), 1);
    const pauses: number[] = [];
    const notes: string[] = [];
    const forwarder = new UpdateForwarder('tgPat000001', { url: rx.url, secret: SECRET }, { fetch: rx.fetch, sleep: instantSleep(pauses), note: (line) => notes.push(line) });
    forwarder.push(update(1));
    forwarder.push(update(2));
    await until(() => rx.seen.length === 5);
    expect(rx.seen.map((s) => (JSON.parse(s.body) as { update_id: number }).update_id)).toEqual([900_001, 900_001, 900_001, 900_001, 900_002]);
    expect(pauses).toEqual([1_000, 2_000, 4_000]);
    expect(notes).toEqual([
      'telegram-bot[tgPat000001] forward: delivery failed (HTTP 502), retrying with 2 updates waiting',
      'telegram-bot[tgPat000001] forward: delivering again after 3 tries',
    ]);
  });

  test('a network error and a timeout count as failures too, and the pause stops growing at five minutes', async () => {
    const pauses: number[] = [];
    const sent: string[] = [];
    let calls = 0;
    const fake = (_url: string | URL | Request, init?: RequestInit): Promise<Response> => {
      calls += 1;
      if (calls === 1) return Promise.reject(new TypeError('fetch failed'));
      if (calls === 2) return Promise.reject(new DOMException('The operation timed out.', 'TimeoutError'));
      if (calls < 14) return Promise.resolve(new Response('', { status: 500 }));
      sent.push(String(init?.body));
      return Promise.resolve(new Response(null, { status: 204 }));
    };
    const notes: string[] = [];
    const forwarder = new UpdateForwarder('tgPat000001', { url: 'https://n8n.example/webhook/pat', secret: SECRET }, { fetch: fake as typeof fetch, sleep: instantSleep(pauses), note: (line) => notes.push(line) });
    forwarder.push(update(1));
    await until(() => sent.length === 1);
    expect(pauses).toEqual([1_000, 2_000, 4_000, 8_000, 16_000, 32_000, 64_000, 128_000, 256_000, 300_000, 300_000, 300_000, 300_000]);
    expect(notes[0]).toBe('telegram-bot[tgPat000001] forward: delivery failed (network error), retrying with 1 update waiting');
    expect(notes).toHaveLength(2);
  });

  test('an update still undelivered after a day is dropped and counted, and no line ever carries its text, chat, secret or url', async () => {
    let clock = 1_765_000_000_000;
    const notes: string[] = [];
    const fake = (): Promise<Response> => Promise.resolve(new Response('', { status: 503 }));
    const sleep = (ms: number): Promise<void> => {
      clock += Math.max(ms, 60 * 60 * 1000);
      return Promise.resolve();
    };
    const forwarder = new UpdateForwarder('tgPat000001', { url: 'https://n8n.example/webhook/7f3c-secret-path', secret: SECRET }, { fetch: fake as unknown as typeof fetch, now: () => clock, sleep, note: (line) => notes.push(line) });
    forwarder.push(update(1, PRIVATE_TEXT));
    forwarder.push(update(2, PRIVATE_TEXT));
    await until(() => notes.some((line) => line.includes('within a day')));
    expect(notes).toContain('telegram-bot[tgPat000001] forward: could not deliver 2 updates within a day, dropped them');
    const all = notes.join('\n');
    for (const hidden of [PRIVATE_TEXT, 'Muller', String(CHAT_ID), 'Anderra Clients', 'Silvan', SECRET, 'n8n.example', '7f3c-secret-path'])
      expect(all).not.toContain(hidden);
  });

  test('a full queue refuses new updates, counts them once room is back, and keeps what it holds in order', async () => {
    const delivered: number[] = [];
    let release: (() => void) | null = null;
    const fake = (_url: string | URL | Request, init?: RequestInit): Promise<Response> =>
      new Promise((resolve) => {
        release = () => {
          delivered.push((JSON.parse(String(init?.body)) as { update_id: number }).update_id);
          resolve(new Response('', { status: 200 }));
        };
      });
    const notes: string[] = [];
    const forwarder = new UpdateForwarder('tgPat000001', { url: 'https://n8n.example/webhook/pat', secret: SECRET }, { fetch: fake as typeof fetch, limit: 2, note: (line) => notes.push(line) });
    for (const n of [1, 2, 3, 4, 5]) forwarder.push(update(n, PRIVATE_TEXT));
    expect(notes).toEqual(['telegram-bot[tgPat000001] forward: queue full at 2 updates, refused new updates']);
    await until(() => release !== null);
    (release as unknown as () => void)();
    release = null;
    await until(() => release !== null);
    (release as unknown as () => void)();
    await until(() => delivered.length === 2);
    expect(delivered).toEqual([900_001, 900_002]);
    expect(notes).toEqual([
      'telegram-bot[tgPat000001] forward: queue full at 2 updates, refused new updates',
      'telegram-bot[tgPat000001] forward: refused 3 updates while the queue was full',
    ]);
    expect(notes.join('\n')).not.toContain(PRIVATE_TEXT);
  });

  test('the queue starts again after it ran empty, even when the next update comes as the last delivery settles', async () => {
    const later = (depth: number, fn: () => void): void => {
      queueMicrotask(depth <= 1 ? fn : () => { later(depth - 1, fn); });
    };
    for (let depth = 1; depth <= 12; depth += 1) {
      const sent: number[] = [];
      let forwarder: UpdateForwarder | null = null;
      const fake = (_url: string | URL | Request, init?: RequestInit): Promise<Response> => {
        const id = (JSON.parse(String(init?.body)) as { update_id: number }).update_id;
        sent.push(id);
        if (id === 900_001) later(depth, () => forwarder?.push(update(2)));
        return Promise.resolve(new Response(null, { status: 200 }));
      };
      forwarder = new UpdateForwarder('tgPat000001', { url: 'https://n8n.example/webhook/pat', secret: SECRET }, { fetch: fake as typeof fetch, note: () => undefined });
      forwarder.push(update(1));
      await until(() => sent.length === 2, 500);
      await new Promise((resolve) => setTimeout(resolve, 5));
      forwarder.push(update(3));
      await until(() => sent.length === 3, 500);
      expect(sent).toEqual([900_001, 900_002, 900_003]);
    }
  });

  test('pushing never waits on the receiver', () => {
    const fake = (): Promise<Response> => new Promise<Response>(() => undefined);
    const forwarder = new UpdateForwarder('tgPat000001', { url: 'https://n8n.example/webhook/pat', secret: SECRET }, { fetch: fake as unknown as typeof fetch, note: () => undefined });
    const started = performance.now();
    for (let n = 1; n <= 1_000; n += 1) forwarder.push(update(n));
    expect(performance.now() - started).toBeLessThan(500);
  });
});

describe('what the poll asks Telegram for', () => {
  test('edits are asked for only while the account forwards, and the rest stays the same', () => {
    const base = ['message', 'channel_post', 'my_chat_member', 'message_reaction', 'message_reaction_count'];
    expect(allowedUpdates(false)).toEqual(base);
    expect(allowedUpdates(true)).toEqual([...base, 'edited_message']);
  });

  test('an edit never reaches the agent', () => {
    const out = spyOn(process.stdout, 'write').mockImplementation(() => true);
    try {
      handleUpdate('tgPat000001', { update_id: 1, edited_message: update(1).message } as unknown as Parameters<typeof handleUpdate>[1]);
      expect(out).not.toHaveBeenCalled();
    } finally {
      out.mockRestore();
    }
  });

  test('only a url and a secret that are both text turn forwarding on', () => {
    expect(forwardTargetOf({ url: 'https://n8n.example/webhook/pat', secret: SECRET })).toEqual({ url: 'https://n8n.example/webhook/pat', secret: SECRET });
    for (const raw of [undefined, null, 'https://n8n.example', { url: 'https://n8n.example' }, { secret: SECRET }, { url: 1, secret: SECRET }])
      expect(forwardTargetOf(raw)).toBeNull();
  });
});
