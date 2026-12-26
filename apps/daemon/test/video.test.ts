import { afterEach, beforeEach, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CHAT_FILE_MAX, chatPartOf } from '@metro-labs/core/chat';
import { isRecord } from '@metro-labs/core/is-record';
import { ApiError } from '@metro-labs/http/api-error';
import { argsDigest } from '@metro-labs/http/args-digest';
import { answerPrompt, changeVideoModel, forgetAllPrompts, promptsSeenBy } from '../src/approvals/pending.ts';
import { forgetChannelAsks } from '../src/mcp/channel-asks.ts';
import { generateVideo, setVideoHost } from '../src/mcp/video-tool.ts';
import { VideoJobs } from '../src/gateway/video-jobs.ts';
import { waitFor } from './wait.ts';
import { bootDaemon } from './http-harness.ts';
import { approvalsCall } from './channel-asks-harness.ts';
import type { SavedPost } from '../src/chat/delivery.ts';

const INITIAL = 'bytedance/seedance-2.6';
const OTHER = 'other/fast';
const LONG = 'other/long';
const TARGET = { chat: 'chat0000001', after: 'turn0000001', users: ['user_one'], owner: 'owner', server: 'agent000001' };
const PROMPT = 'private test prompt';
const FILE = { name: 'clip.mp4', type: 'video/mp4', id: 'file0000001', size: 27 };
const MP4 = { path: '/home/agent/videos/clip.mp4', size: FILE.size };
let dir: string;
type Host = ConstructorParameters<typeof VideoJobs>[0];

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'metro-video-'));
});

afterEach(() => {
  setVideoHost(null);
  forgetAllPrompts();
  forgetChannelAsks();
  rmSync(dir, { recursive: true, force: true });
});

let long = { duration: 5, resolution: '768p' };

function mockQuote(body: Record<string, unknown>, price: number, account = 'account-1') {
  if (body.action !== 'quote' || !isRecord(body.options)) throw new Error('Only quotes expected');
  const { model, duration, resolution, generate_audio, ...fixed } = body.options;
  if (model === LONG && body.closest !== true) return Response.json({ error: 'Choose a supported duration.' }, { status: 400 });
  const settings = model === LONG ? { ...long, audio: true } : { duration, resolution, audio: generate_audio ?? false };
  const requestHash = argsDigest({ fixed, account });
  const fingerprint = argsDigest({ requestHash, model, price, ...settings });
  return Response.json({
    ticket: `sealed:${String(model)}`, key: 'key', estimate: price, fingerprint, ...settings, connection: account, requestHash,
    models: [...new Set([INITIAL, OTHER, model, LONG])].map((id) => ({ id, name: id, estimate: id === model ? price : null, ...(id === LONG ? { reason: '5s minimum, 768p only, always has audio' } : {}) })),
  });
}

function fixture() {
  const posted: SavedPost[] = [];
  const requests: Record<string, unknown>[] = [];
  const host: Host = {
    dir, now: Date.now, current: () => true,
    request: (_, body) => {
      requests.push(body);
      if (body.action === 'submit') return Promise.resolve(Response.json({ jobId: 'provider-id', ticket: 'poll' }));
      if (body.action === 'status') return Promise.resolve(Response.json({ state: 'completed', cost: 0.412, ticket: 'download' }));
      return Promise.resolve(new Response('media'));
    },
    save: () => Promise.resolve(MP4), share: () => Promise.resolve(FILE),
    post: (post) => { posted.push(post); return Promise.resolve(); }, refused: () => false,
  };
  return { host, requests, posted };
}

test('a single approval covers the price, options, exact bytes and asker, never a mutable frame path alone', async () => {
  const frame = join(dir, 'image.png');
  const image = Buffer.from('89504e470d0a1a0a11', 'hex');
  writeFileSync(frame, image);
  let price = 0.40608;
  let ran = 0;
  setVideoHost({
    target: () => TARGET,
    request: (_, body) => Promise.resolve(mockQuote(body, price)),
    enqueue: () => { ran += 1; return 'job'; },
  });
  const args = { prompt: PROMPT, first_frame: frame, model: 'bytedance/seedance-2.6-flash' };
  const call = (approval?: string) => generateVideo({ ...args, approval }, 'stream', TARGET.users);
  expect((await generateVideo(args, 'stream', ['other'])).isError).toBe(true);
  expect(promptsSeenBy('user_one')).toHaveLength(0);
  const result = (await call()).content[0]?.text;
  expect(result).toContain('needs_approval');
  const part = chatPartOf({ type: 'tool', id: 'tool', name: 'mcp__metro__generate_video', input: JSON.stringify(args), result });
  expect(JSON.stringify(part)).not.toContain(PROMPT);
  expect(JSON.stringify(part)).toContain('video_request');
  const [ask] = promptsSeenBy('user_one');
  if (ask === undefined) throw new Error('Expected an approval');
  expect(promptsSeenBy('other')).toHaveLength(0);
  for (const field of [args.model, '720p', '16:9', '0.4061', 'generate_audio', frame]) expect(ask.preview).toContain(field);
  expect(ask.preview).not.toContain('base64');
  await answerPrompt(ask.requestId, 'allow', 'page', 'test', ask.video?.quote);
  price = 1;
  await call(ask.requestId);
  price = 0.40608;
  writeFileSync(frame, Buffer.concat([image, image]));
  await call(ask.requestId);
  expect(ran).toBe(0);
  writeFileSync(frame, image);
  const queued = (await call(ask.requestId)).content[0]?.text;
  expect(queued).toContain(`queued with ${args.model}. Metro will post`);
  await call(ask.requestId);
  expect(ran).toBe(1);
});

test('only the asker can change a quote, a switch cannot approve, and only the new model can run once', async () => {
  const page = await bootDaemon({});
  const user = 'user_01ALICE';
  const other = 'user_01BOB';
  const target = { ...TARGET, users: [user] };
  const tickets: string[] = [];
  let price = 1.01088;
  let account = 'one';
  let quotes = 0;
  let pause: Promise<void> | undefined;
  setVideoHost({
    target: () => target,
    request: async (_, body) => {
      quotes += 1;
      await pause;
      return mockQuote(body, price, account);
    },
    enqueue: (_, key, ticket) => { tickets.push(`${key}:${ticket}`); return 'job'; },
  });
  try {
    const call = (approval?: string) => generateVideo({ prompt: PROMPT, seed: 9, approval }, 'stream', [user]);
    const first = await call();
    const [ask] = promptsSeenBy(user);
    if (!ask?.video) throw new Error('Expected the default video selector');
    const { requestId: id, video: { quote, request } } = ask;
    expect(first.content[0]?.text).toContain(request);
    expect(ask.preview).toContain(INITIAL);
    const post = async (body: unknown, as = user) => (await approvalsCall(page, 'POST', `/${id}`, body, as, 'admin')).status;
    const change = { quote, model: OTHER };
    expect(await post(change, other)).toBe(404);
    expect(await post({ quote, decision: 'allow' }, other)).toBe(404);
    expect(await post({ ...change, decision: 'allow' })).toBe(400);
    expect(await post({ quote, model: 'incompatible' })).toBe(400);
    expect(await post({ decision: 'allow' })).toBe(409);
    expect(quotes).toBe(1);
    account = 'two';
    expect(await post(change)).toBe(409);
    account = 'one';
    price = 0.40608;
    const pending = Promise.withResolvers<void>();
    pause = pending.promise;
    const switching = post(change);
    await waitFor(() => quotes === 3);
    expect(await post({ quote, decision: 'allow' })).toBe(409);
    expect(await post(change)).toBe(409);
    pending.resolve();
    expect(await switching).toBe(200);
    const [fresh] = promptsSeenBy(user);
    if (!fresh?.video) throw new Error('Missing new quote');
    expect(fresh.video.request).toBe(request);
    expect(fresh.video.quote).not.toBe(quote);
    for (const word of [OTHER, '0.4061', 'seed', PROMPT, 'one']) expect(fresh.preview).toContain(word);
    expect(fresh.preview).not.toContain(request);
    expect(await post({ quote, decision: 'allow' })).toBe(409);
    expect(await post(change)).toBe(409);
    expect(await post({ decision: 'allow' })).toBe(409);
    expect(tickets).toEqual([]);
    expect(await post({ model: INITIAL, quote: fresh.video.quote })).toBe(200);
    const back = promptsSeenBy(user)[0]?.video;
    if (!back) throw new Error('Missing return quote');
    expect(back.quote).not.toBe(quote);
    expect(await post({ quote, decision: 'allow' })).toBe(409);
    expect(await post({ model: OTHER, quote: back.quote })).toBe(200);
    expect(await post({ quote: fresh.video.quote, decision: 'allow' })).toBe(409);
    const answer = { quote: promptsSeenBy(user)[0]?.video?.quote, decision: 'allow' };
    expect(await post(answer)).toBe(200);
    expect(await post(answer)).toBe(404);
    await generateVideo({ prompt: 'different', seed: 9, approval: id }, 'stream', [user]);
    expect(tickets).toEqual([]);
    const results = await Promise.all([call(id), call(id)]);
    expect(tickets).toEqual([`key:sealed:${OTHER}`]);
    expect(JSON.stringify(results)).toContain(`queued with ${OTHER}. The person who asked chose this model on the approval card instead of ${INITIAL}.`);
  } finally {
    await page.close();
  }
});

test('a model that needs other settings shows them before approval, runs only with those, once, and a return restores the original', async () => {
  const queued: string[] = [];
  const asked: unknown[] = [];
  setVideoHost({
    target: () => TARGET,
    request: (_, body) => { asked.push(body.options); return Promise.resolve(mockQuote(body, 0.1)); },
    enqueue: (_, _key, ticket) => { queued.push(ticket); return 'job'; },
  });
  const call = async (approval?: string) => (await generateVideo({ prompt: PROMPT, approval }, 'stream', TARGET.users)).content[0]?.text;
  const shown = () => {
    const [ask] = promptsSeenBy('user_one');
    if (!ask?.video) throw new Error('Expected a quote');
    const { model, duration, resolution, generate_audio } = JSON.parse(ask.preview) as Record<string, unknown>;
    return { id: ask.requestId, quote: ask.video.quote, models: ask.video.models, settings: [model, duration, resolution, generate_audio] };
  };
  const pick = (model: string) => changeVideoModel(shown().id, 'user_one', model, shown().quote);
  await call();
  const { id, models, settings } = shown();
  expect(settings).toEqual([INITIAL, 4, '720p', false]);
  expect(models.find((model) => model.id === LONG)?.reason).toBe('5s minimum, 768p only, always has audio');
  await pick(LONG);
  expect(shown().settings).toEqual([LONG, 5, '768p', true]);
  await pick(INITIAL);
  expect(shown().settings).toEqual(settings);
  await pick(LONG);
  await answerPrompt(id, 'allow', 'page', 'test', shown().quote);
  long = { duration: 6, resolution: '768p' };
  expect(await call(id)).toContain('needs_approval');
  expect(queued).toEqual([]);
  long = { duration: 5, resolution: '768p' };
  const [ran] = [await call(id), await call(id)];
  expect(ran).toContain(`queued with ${LONG}.`);
  expect(ran).toContain('as the card showed: 5 s at 768p with audio.');
  expect(queued).toEqual([`sealed:${LONG}`]);
  for (const options of asked.slice(1)) expect(options).toMatchObject({ duration: 4, resolution: '720p' });
});

test('a switch belongs only to its approval, not a new proposal, and a denial still covers the chosen model', async () => {
  const requested: unknown[] = [];
  setVideoHost({
    target: () => TARGET,
    request: (_, body) => {
      if (isRecord(body.options)) requested.push(body.options.model);
      return Promise.resolve(mockQuote(body, 1));
    },
    enqueue: () => { throw new Error('Never enqueue a denied video'); },
  });
  const call = (approval?: string) => generateVideo({ prompt: PROMPT, model: INITIAL, approval }, 'stream', TARGET.users);
  await call();
  const [first] = promptsSeenBy('user_one');
  if (!first?.video) throw new Error('Expected a quote');
  const switched = await changeVideoModel(first.requestId, 'user_one', OTHER, first.video.quote);
  await call();
  await answerPrompt(first.requestId, 'deny', 'page', 'test', switched.video?.quote);
  expect((await call(first.requestId)).content[0]?.text).toContain('Denied by the owner');
  expect(requested).toEqual([INITIAL, OTHER, INITIAL, OTHER]);
});

test('restarts resume at the receipt, download and signed chat post, never submitting twice', async () => {
  const { host, requests, posted } = fixture();
  const queue = new VideoJobs(host);
  const id = queue.enqueue(TARGET, 'idempotency', 'sealed');
  const path = join(dir, `${id}.json`);
  expect(statSync(path).mode & 0o777).toBe(0o600);
  expect(readFileSync(path, 'utf8')).toContain('idempotency');
  expect(requests).toHaveLength(0);
  await Promise.all([queue.tick(), queue.tick()]);
  expect(readFileSync(path, 'utf8')).toContain('provider-id');
  expect(readFileSync(path, 'utf8')).not.toContain('sealed');
  for (let i = 0; i < 4; i += 1) await new VideoJobs(host).tick();
  expect(requests).toEqual([{ action: 'submit', ticket: 'sealed' }, { action: 'status', ticket: 'poll' }, { action: 'download', ticket: 'download' }]);
  expect(posted).toHaveLength(1);
  expect(posted[0]).toMatchObject({ chat: TARGET.chat, after: TARGET.after, id });
  expect(posted[0]?.reply.parts).toContainEqual({ type: 'file', file: FILE });
  expect(JSON.stringify(posted)).toContain('0.412');
  expect(readdirSync(dir)).toEqual([]);
});

test('a box reassigned while a download is in flight never saves or shares that response', async () => {
  const { host, posted } = fixture();
  const queue = new VideoJobs(host);
  queue.enqueue(TARGET, 'key', 'sealed');
  await queue.tick();
  await queue.tick();
  let saves = 0;
  host.save = () => { saves += 1; return Promise.resolve(MP4); };
  host.request = () => { host.current = () => false; return Promise.resolve(new Response('private media')); };
  await queue.tick();
  await queue.tick();
  expect(saves).toBe(0);
  expect(posted).toHaveLength(0);
});

test('an interrupted submit retries the identical sealed request, never across a move or after expiry', async () => {
  const { host, requests, posted } = fixture();
  host.request = (_, body) => { requests.push(body); return Promise.reject(new Error('lost receipt')); };
  new VideoJobs(host).enqueue(TARGET, 'key', 'same-key-and-body');
  await new VideoJobs(host).tick();
  await new VideoJobs(host).tick();
  expect(requests[0]).toEqual(requests[1]);
  await new VideoJobs({ ...host, current: () => false }).tick();
  host.now = () => Date.now() + 24 * 60 * 60_000;
  await new VideoJobs(host).tick();
  await new VideoJobs(host).tick();
  expect(requests).toHaveLength(2);
  expect(JSON.stringify(posted)).toContain('Do not submit another job');
});

test('only a submit refused before any other attempt says that nothing was charged', async () => {
  const { host, posted } = fixture();
  const refuse = () => Promise.reject(new ApiError('OpenRouter refused the video request (HTTP 402).', 400));
  const lost = () => Promise.reject(new Error('lost receipt'));
  const run = async (attempts: Host['request'][], older = false) => {
    const id = new VideoJobs(host).enqueue(TARGET, 'key', 'sealed');
    const path = join(dir, `${id}.json`);
    if (older) writeFileSync(path, readFileSync(path, 'utf8').replace('"sent":false,', ''));
    for (const attempt of [...attempts, lost]) {
      host.request = attempt;
      await new VideoJobs(host).tick();
    }
    return JSON.stringify(posted.at(-1));
  };
  const definite = await run([refuse]);
  expect(definite).toContain('(HTTP 402). No video job was created, so nothing was charged.');
  expect(definite).not.toContain('Do not submit another job');
  for (const uncertain of [await run([lost, refuse]), await run([refuse], true)]) {
    expect(uncertain).toContain('may have incurred a charge. Do not submit another job before checking');
    expect(uncertain).not.toContain('nothing was charged');
  }
  expect(posted).toHaveLength(3);
});

test('oversize video stays on disk and a failed generation is reported without provider text', async () => {
  const { host, posted } = fixture();
  host.save = () => Promise.resolve({ ...MP4, size: CHAT_FILE_MAX + 1 });
  const queue = new VideoJobs(host);
  queue.enqueue(TARGET, 'key', 'sealed');
  for (let i = 0; i < 4; i += 1) await queue.tick();
  expect(JSON.stringify(posted)).toContain('64 MB');
  expect(JSON.stringify(posted)).toContain(MP4.path);
  expect(posted[0]?.reply.parts).toHaveLength(1);
  queue.enqueue(TARGET, 'another', 'sealed');
  await queue.tick();
  host.request = () => Promise.resolve(Response.json({ state: 'failed', error: PROMPT }));
  await queue.tick();
  await queue.tick();
  expect(JSON.stringify(posted[1])).toContain('failed');
  expect(JSON.stringify(posted)).not.toContain(PROMPT);
});
