import { afterEach, beforeEach, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CHAT_FILE_MAX, chatPartOf } from '@metro-labs/core/chat';
import { argsDigest } from '@metro-labs/http/args-digest';
import { answerPrompt, forgetAllPrompts, promptsSeenBy } from '../src/approvals/pending.ts';
import { forgetChannelAsks } from '../src/mcp/channel-asks.ts';
import { generateVideo, setVideoHost } from '../src/mcp/video-tool.ts';
import { VideoJobs } from '../src/gateway/video-jobs.ts';
import type { SavedPost } from '../src/chat/delivery.ts';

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
    request: (_, body) => Promise.resolve(Response.json({ ticket: 'sealed', key: 'key', estimate: price, fingerprint: argsDigest(body), audio: false })),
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
  await answerPrompt(ask.requestId, 'allow', 'page');
  price = 1;
  await call(ask.requestId);
  price = 0.40608;
  writeFileSync(frame, Buffer.concat([image, image]));
  await call(ask.requestId);
  expect(ran).toBe(0);
  writeFileSync(frame, image);
  expect((await call(ask.requestId)).content[0]?.text).toContain('queued');
  await call(ask.requestId);
  expect(ran).toBe(1);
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
