import { afterAll, beforeAll, beforeEach, expect, spyOn, test } from 'bun:test';
import { CHAT_MCP_HEADER, CHAT_USERS_HEADER } from '@metro-labs/core/chat';
import { log } from '@metro-labs/core/log';
import { modelCalls, modelConnections } from '@metro-labs/connectors/db/schema';
import { videoOptions } from '../src/video-options.ts';
import { addBox, addConnection, addKey, PGLITE_START_MS, startApp, testDb, type TestApp } from './helpers.ts';

const MODEL = 'bytedance/seedance-2.6-flash';
const PROMPT = 'private video prompt 0007';
const KEY = 'private-key-177';
const OPTIONS = { model: MODEL, prompt: PROMPT, duration: 4, resolution: '720p', aspect_ratio: '16:9' };
const ENTRY = {
  id: MODEL, supported_durations: [-1, 4, 5], supported_resolutions: ['720p', '4K'], supported_aspect_ratios: ['16:9'],
  supported_sizes: ['1280x720', '3840x2160'], supported_frame_images: ['first_frame'], seed: true, generate_audio: true,
  output_modalities: [{ type: 'video', supported_parameters: { generate_audio: { type: 'boolean' } } }],
  pricing_skus: { video_tokens: '0.0000047', video_tokens_without_audio: '0.0000047', video_tokens_4k: '0.0000052' },
};
const LONG = {
  ...ENTRY, id: 'other/long', name: 'Long', supported_durations: [10, 5], supported_resolutions: ['768p'],
  pricing_skus: { cents_per_video_output_second_768p: '2' },
};
const FIXED = { output_modalities: [{ type: 'video' }], generate_audio: true };
const MODELS = { data: [LONG, ENTRY] };
const BASE = 'https://openrouter.ai/api/v1/videos';
const CONTENT = `${BASE}/job-7/content?index=0`;
const CHAT = 'chat0000001';
let db: Awaited<ReturnType<typeof testDb>>;
let app: TestApp;
let token: string;
let other: string;
let external: string;
let now = Date.now();
let link = CONTENT;
let answer: () => Response;
const receipt = () => Response.json({ id: 'job-7', polling_url: 'https://example.org/' }, { status: 202 });
const seen: { url: string; init: RequestInit }[] = [];

function provider(url: string, init: RequestInit = {}): Promise<Response> {
  seen.push({ url, init });
  if (url === `${BASE}/models`) return Promise.resolve(Response.json(MODELS));
  if (url === BASE) return Promise.resolve(answer());
  if (url === `${BASE}/job-7`) return Promise.resolve(Response.json({ id: 'job-7', status: 'completed', usage: { cost: 0.401234 }, unsigned_urls: [link], urls: ['private signed url'] }));
  if (url === CONTENT) return Promise.resolve(new Response('bytes', { headers: { 'content-type': 'video/mp4', 'x-private': KEY } }));
  throw new Error('Unexpected provider request');
}

beforeAll(async () => {
  db = await testDb();
  token = await addBox(db.db, 'agent000001');
  other = await addBox(db.db, 'agent000002');
  external = (await addKey(db.db, 'agent000001', ['gateway'])).key;
  await addConnection(db.db, 'conn0000001', 'openrouter', { kind: 'key', apiKey: KEY });
  app = await startApp(db.db, {}, provider, () => now);
}, PGLITE_START_MS);

beforeEach(async () => {
  link = CONTENT;
  answer = receipt;
  seen.length = 0;
  now = Date.now();
  app.deps.askersMayPick = (_, users) => Promise.resolve(users[0] === 'person');
  await db.db.update(modelConnections).set({ zdr: false });
  await db.db.delete(modelCalls);
});

afterAll(async () => {
  await app.close();
  await db.client.close();
});

function post(body: unknown, bearer = token, chat = CHAT, user = 'person') {
  return fetch(`${app.base}/v1/video`, {
    method: 'POST', headers: { authorization: `Bearer ${bearer}`, [CHAT_MCP_HEADER]: chat, [CHAT_USERS_HEADER]: user },
    body: JSON.stringify(body),
  });
}

const call = (action: string, ticket?: string, bearer?: string, chat?: string, user?: string) =>
  post(action === 'quote' ? { action, options: OPTIONS } : { action, ticket }, bearer, chat, user);

async function next(action: string, ticket?: string) {
  const res = await call(action, ticket);
  const text = await res.text();
  expect(res.status).toBe(200);
  for (const hidden of [PROMPT, KEY, CONTENT, 'private signed url']) expect(text).not.toContain(hidden);
  const result = JSON.parse(text) as { ticket: string; key: string; cost: number };
  expect(typeof result.ticket).toBe('string');
  return result;
}

test('validates against the live catalog, prices the selected dimensions, and sends only frame images', () => {
  const image = 'data:image/png;base64,aGVsbG8=';
  const quoted = videoOptions({ ...OPTIONS, first_frame: image }, MODELS);
  expect(quoted.estimate).toBeCloseTo(0.40608, 6);
  expect(quoted.body.frame_images).toEqual([{ type: 'image_url', frame_type: 'first_frame', image_url: { url: image } }]);
  expect(videoOptions({ ...OPTIONS, resolution: '4K' }, MODELS).estimate).toBeCloseTo(4.04352, 5);
  for (const bad of [{ duration: -1 }, { duration: 7 }, { resolution: '1080p' }, { aspect_ratio: '1:1' }, { model: 'fake' }, { seed: 4.1 }, { generate_audio: 1 }, { last_frame: image }, { input_references: [] }]) {
    expect(() => videoOptions({ ...OPTIONS, ...bad }, MODELS)).toThrow();
  }
  const model = { ...ENTRY, id: 'other/video', pricing_skus: { duration_seconds_without_audio_720p: '0.05' } };
  const options = { ...OPTIONS, model: model.id };
  expect(videoOptions(options, { data: [model] }).estimate).toBeCloseTo(0.2);
  expect(videoOptions(options, { data: [{ ...model, pricing_skus: {} }] }).estimate).toBeNull();
});

test('a quote offers only exact matches for the effective options, using the same checks as a fresh pick', () => {
  const frame = 'data:image/png;base64,aGVsbG8=';
  const input = { ...OPTIONS, first_frame: frame, last_frame: frame, seed: 0 };
  const base = { ...ENTRY, supported_frame_images: ['first_frame', 'last_frame'] };
  const valid = { ...base, id: 'provider/new', name: 'Live name', pricing_skus: { duration_seconds: '0.05' } };
  const unknown = { ...base, id: 'provider/unknown', pricing_skus: {} };
  const rejected = [
    { supported_durations: [5] }, { supported_resolutions: ['1080p'] }, { supported_aspect_ratios: ['9:16'] },
    { supported_frame_images: ['first_frame'] }, { supported_frame_images: ['last_frame'] }, { seed: false },
    { output_modalities: [{ type: 'video' }], generate_audio: true }, { required_input_modalities: ['audio'] },
    { required_input_modalities: ['video'] }, { supported_tasks: ['edit'] }, { supported_tasks: ['upscale'] },
    { input_modalities: [{ type: 'image' }] },
  ].map((fields, index) => ({ ...base, ...fields, id: `other/${String(index)}` }));
  const catalogue = { data: [base, valid, unknown, ...rejected] };
  const quote = videoOptions(input, catalogue);
  expect(quote.models).toEqual([
    { id: MODEL, name: MODEL, estimate: quote.estimate }, { id: valid.id, name: valid.name, estimate: 0.2 },
    { id: unknown.id, name: unknown.id, estimate: null },
  ]);
  for (const { id } of rejected) expect(() => videoOptions({ ...input, model: id, generate_audio: false }, catalogue)).toThrow();
  expect(videoOptions({ ...input, model: valid.id }, catalogue).body).toEqual({ ...quote.body, model: valid.id });
  expect(videoOptions(OPTIONS, { data: [ENTRY, { ...valid, required_input_modalities: ['image'] }] }).models).toHaveLength(1);
});

test('only a declared audio toggle overrides the default, and fixed audio is priced and shown as such', () => {
  const on = videoOptions({ ...OPTIONS, generate_audio: true }, MODELS);
  expect(on.body.generate_audio).toBe(true);
  expect(videoOptions(OPTIONS, MODELS).body.generate_audio).toBe(false);
  const fixed = { data: [{ ...ENTRY, output_modalities: [{ type: 'video' }], pricing_skus: { duration_seconds_with_audio: '0.12' } }] };
  const quoted = videoOptions(OPTIONS, fixed);
  expect(quoted.body.generate_audio).toBeUndefined();
  expect(quoted.audio).toBe(true);
  expect(quoted.estimate).toBeCloseTo(0.48);
  expect(() => videoOptions({ ...OPTIONS, generate_audio: false }, fixed)).toThrow('audio');
});

test('models that need another duration, resolution or audio come last with the reason, and the rest stay hidden', () => {
  const adjustable = [
    [{ supported_durations: [5, 6] }, '5s minimum'], [{ supported_durations: [1, 3] }, '3s maximum'], [{ supported_durations: [5, 3] }, 'no 4s'],
    [{ supported_durations: [8] }, '8s only'], [{ supported_resolutions: ['2K', '1080p'] }, '1080p minimum'], [{ supported_resolutions: ['480p', '360p'] }, '480p maximum'],
    [{ supported_resolutions: ['1080p', '480p'] }, 'no 720p'], [FIXED, 'always has audio'], [{ ...FIXED, generate_audio: null }, 'audio not listed'],
    [{ ...FIXED, supported_durations: [5, 10], supported_resolutions: ['768p'] }, '5s minimum, 768p only, always has audio'],
  ] as const;
  const hidden = [
    { supported_durations: null }, { supported_resolutions: [] }, { supported_aspect_ratios: ['9:16'] }, { supported_tasks: ['edit'] }, { supported_tasks: ['upscale'] },
    { required_input_modalities: ['text', 'image'] }, { required_input_modalities: ['audio'] }, { input_modalities: [{ type: 'image' }] },
  ];
  const rows = adjustable.map(([fields], index) => ({ ...ENTRY, ...fields, id: `other/${String(index)}` }));
  const never = hidden.map((fields, index) => ({ ...LONG, ...fields, id: `never/${String(index)}` }));
  const catalogue = { data: [...rows, ...never, ENTRY] };
  const { models } = videoOptions(OPTIONS, catalogue, false);
  expect(models.map(({ id, reason }) => [id, reason])).toEqual([[MODEL, undefined], ...adjustable.map(([, reason], index) => [`other/${String(index)}`, reason])]);
  for (const { id } of rows) expect(() => videoOptions({ ...OPTIONS, model: id, generate_audio: false }, catalogue, false)).toThrow();
  for (const { id } of never) expect(() => videoOptions({ ...OPTIONS, model: id }, catalogue, true)).toThrow();
  expect(videoOptions(OPTIONS, catalogue).models).toEqual(models.slice(0, 1));
});

test('a switch takes the closest supported settings, the lower one on a tie, and keeps the settings a model supports', () => {
  const closest = (fields: Record<string, unknown>, asked: Record<string, unknown> = {}) => {
    const { body, audio } = videoOptions({ ...OPTIONS, model: LONG.id, ...asked }, { data: [{ ...ENTRY, id: LONG.id, ...fields }] }, true);
    return [body.duration, body.resolution, audio];
  };
  expect(closest({})).toEqual([4, '720p', false]);
  expect(closest({ supported_durations: [10, 5], supported_resolutions: ['768p'] })).toEqual([5, '768p', false]);
  expect(closest({ supported_durations: [5, 3], supported_resolutions: ['960p', '480p'] })).toEqual([3, '480p', false]);
  expect(closest({ supported_durations: [-1, 6, 9] }, { duration: 8 })).toEqual([9, '720p', false]);
  expect(closest({ supported_resolutions: ['4K', '2K'] })).toEqual([4, '2K', false]);
  expect(closest({ supported_resolutions: ['2K', '720p'] }, { resolution: '4K' })).toEqual([4, '2K', false]);
  expect(closest(FIXED, { generate_audio: false })).toEqual([4, '720p', true]);
  expect(closest({ ...FIXED, generate_audio: false }, { generate_audio: true })).toEqual([4, '720p', false]);
  for (const bad of [{ duration: 0 }, { duration: '4' }, { resolution: 'big' }, { generate_audio: 1 }, { aspect_ratio: '1:1' }, { seed: 4.1 }, { prompt: '' }]) expect(() => closest({}, bad)).toThrow();
});

test('reads a price per second of output in dollars or cents, and adds the price of each frame image', () => {
  const priced = (pricing_skus: Record<string, string>, extra = {}) => videoOptions({ ...OPTIONS, ...extra }, { data: [{ ...ENTRY, pricing_skus }] }).estimate;
  expect(priced({ video_input_seconds: '0.5', video_output_seconds_720p: '0.08' })).toBeCloseTo(0.32);
  expect(priced({ cents_per_second_output: '12', cents_per_second_output_720p: '15' })).toBeCloseTo(0.6);
  const cents = { cents_per_image_input: '1', cents_per_video_output_second_720p: '14' };
  expect(priced(cents)).toBeCloseTo(0.56);
  expect(priced(cents, { first_frame: 'data:image/png;base64,aGVsbG8=' })).toBeCloseTo(0.57);
  expect(priced({ cents_per_second_output_low_720p: '10', cents_per_second_output_high_720p: '12' })).toBeNull();
});

test('the server fits the settings itself, binds them to the quote and submits exactly those', async () => {
  const quote = async (model: string, closest?: unknown) => {
    const res = await post({ action: 'quote', options: { ...OPTIONS, model, generate_audio: false }, closest });
    return { status: res.status, ...(await res.json() as { ticket: string; fingerprint: string; requestHash: string; models: unknown[] }) };
  };
  const first = await quote(MODEL, false);
  expect(first).toMatchObject({ duration: 4, resolution: '720p', audio: false });
  expect(first.models).toContainEqual({ id: LONG.id, name: 'Long', estimate: 0.1, reason: '5s minimum, 768p only' });
  for (const closest of [undefined, false, 'yes']) expect((await quote(LONG.id, closest)).status).toBe(400);
  const fitted = await quote(LONG.id, true);
  expect(fitted).toMatchObject({ status: 200, duration: 5, resolution: '768p', audio: false, estimate: 0.1, requestHash: first.requestHash });
  expect(fitted.fingerprint).not.toBe(first.fingerprint);
  expect((await quote(MODEL, true)).fingerprint).toBe(first.fingerprint);
  await next('submit', fitted.ticket);
  const [sent] = seen.filter(({ url }) => url === BASE);
  expect(JSON.parse(String(sent?.init.body))).toEqual({ model: LONG.id, prompt: PROMPT, duration: 5, resolution: '768p', aspect_ratio: '16:9', generate_audio: false });
});

test('no video via an access key, an unauthorized asker or a ZDR connection, including after quoting', async () => {
  expect((await call('quote', undefined, external)).status).toBe(403);
  expect((await call('quote', undefined, token, CHAT, 'other')).status).toBe(403);
  const quote = await next('quote');
  await db.db.update(modelConnections).set({ zdr: true });
  expect(await (await call('quote')).text()).toContain('separate non-ZDR');
  expect((await call('submit', quote.ticket)).status).toBe(403);
  expect(seen.map((item) => item.url)).toEqual([`${BASE}/models`]);
});

test('sealed requests can recover one receipt but cannot be replayed outside the billing window', async () => {
  const quote = await next('quote');
  await next('submit', quote.ticket);
  await next('submit', quote.ticket);
  now += 24 * 60 * 60_000;
  expect((await call('submit', quote.ticket)).status).toBe(410);
  const submits = seen.filter(({ url }) => url === BASE);
  expect(submits.map(({ init }) => new Headers(init.headers).get('idempotency-key'))).toEqual([quote.key, quote.key]);
  expect(submits[0]?.init.body).toBe(submits[1]?.init.body);
});

test('scope follows every ticket, never exposes a credential or prompt and records actual cost once', async () => {
  const logged: unknown[] = [];
  const spies = [spyOn(log, 'warn'), spyOn(log, 'info')].map((spy) => spy.mockImplementation((...args: unknown[]) => { logged.push(args); }));
  try {
    const quote = await next('quote');
    const submitted = await next('submit', quote.ticket);
    const done = await next('status', submitted.ticket);
    await next('status', submitted.ticket);
    expect(done.cost).toBe(0.401234);
    for (const [action, ticket] of [['submit', quote.ticket], ['status', submitted.ticket], ['download', done.ticket]] as const) {
      expect((await call(action, ticket, other)).status).toBe(404);
      expect((await call(action, ticket, token, 'chat0000002')).status).toBe(404);
      const lookup = app.deps.callerOf;
      app.deps.callerOf = async (key) => {
        const caller = await lookup(key);
        return caller === null ? null : { ...caller, owner: 'another-owner' };
      };
      expect((await call(action, ticket)).status).toBe(404);
      app.deps.callerOf = lookup;
    }
    expect((await call('download', submitted.ticket)).status).toBe(404);
    const video = await call('download', done.ticket);
    expect(await video.text()).toBe('bytes');
    expect(video.headers.get('x-private')).toBeNull();
    for (const { init } of seen) {
      expect(init.redirect).toBe('error');
      expect(new Headers(init.headers).get('authorization')).toBe(`Bearer ${KEY}`);
    }
    const rows = await db.db.select().from(modelCalls);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ costMicros: 401234, chat: CHAT, model: MODEL, agent: 'agent000001' });
    for (const hidden of [PROMPT, KEY, CONTENT]) expect(JSON.stringify([rows, logged])).not.toContain(hidden);
  } finally {
    for (const spy of spies) spy.mockRestore();
  }
});

test('refuses a different origin or another job in a download URL', async () => {
  const submitted = await next('submit', (await next('quote')).ticket);
  for (link of ['https://example.org/content', `${BASE}/someone-else/content`]) expect((await call('status', submitted.ticket)).status).toBe(400);
  expect(seen).toHaveLength(4);
});

async function refusal(status: number, body: unknown, retryAfter?: string) {
  const { ticket } = await next('quote');
  seen.length = 0;
  answer = () => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers: retryAfter === undefined ? {} : { 'Retry-After': retryAfter } });
  const warn = spyOn(log, 'warn').mockImplementation(() => undefined);
  try {
    const res = await call('submit', ticket);
    const text = await res.text();
    expect(seen).toHaveLength(1);
    expect(warn).toHaveBeenCalledTimes(1);
    const logged = warn.mock.calls[0]?.[0];
    for (const hidden of [PROMPT, KEY, 'provider text']) expect(text + JSON.stringify(warn.mock.calls)).not.toContain(hidden);
    return { status: res.status, text, logged };
  } finally {
    warn.mockRestore();
  }
}

const refused = (limit_source?: unknown) => ({ error: { code: 402, message: `provider text ${PROMPT} ${KEY}`, metadata: { limit_source, remedy_hint: 'provider text' } } });

test('a refused submit names the limit, the connection and the next step, logs the cause, and is sent once', async () => {
  const connection = 'openrouter account';
  for (const [source, retryAfter, words] of [
    ['openrouter_credits', undefined, ['do not cover the estimated cost', 'Add credits']],
    ['openrouter_key_limit', undefined, ['has reached its credit limit', "Raise the key's limit"]],
    ['openrouter_in_flight_budget', '45', ['spending budget', 'Wait at least 45 seconds']],
    ['openrouter_in_flight_budget', 'soon', ['spending budget', 'Wait a few minutes']],
    ['openrouter_something_new', undefined, ['does not have enough credits or has reached a limit']],
  ] as const) {
    const { status, text, logged } = await refusal(402, refused(source), retryAfter);
    expect(status).toBe(400);
    for (const word of ['HTTP 402', connection, ...words]) expect(text).toContain(word);
    expect(logged).toEqual({ status: 402, limitSource: source, retryAfter: retryAfter === '45' ? '45' : '', connection });
  }
});

test('a refusal without a usable cause stays general and never repeats the provider', async () => {
  const general = 'does not have enough credits or has reached a limit';
  for (const body of ['', 'provider text', '[]', refused(), refused(7), refused(`openrouter_${KEY}`), { ...refused('openrouter_credits'), pad: 'x'.repeat(20_000) }]) {
    const { text, logged } = await refusal(402, body);
    expect(text).toContain(general);
    expect(logged).toMatchObject({ limitSource: '' });
  }
  expect((await refusal(402, '', '30')).text).toContain('Wait at least 30 seconds');
  expect((await refusal(401, refused())).text).toContain('invalid or revoked');
  expect((await refusal(403, refused())).text).toContain('spending limit');
  expect((await refusal(403, refused('openrouter_key_limit'))).text).toContain('has reached its credit limit');
  expect((await refusal(400, refused())).text).toContain('OpenRouter refused the video request (HTTP 400).');
  const uncertain = await refusal(503, refused('openrouter_credits'), '5');
  expect(uncertain.status).toBe(503);
  expect(uncertain.text).toContain('OpenRouter refused the video request (HTTP 503).');
});
