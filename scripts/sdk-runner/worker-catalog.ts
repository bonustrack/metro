import assert from 'node:assert/strict';
import { randomInt } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { modelConnections } from '../../packages/connectors/src/db/schema.ts';
import { sealModelSecret } from '../../packages/connectors/src/model-secret.ts';
import { noteUsage } from '../../packages/inference/src/usage.ts';
import { handleGatewayRelay } from '../../apps/daemon/src/gateway/relay.ts';
import { addBox, addConnection, MASTER, OWNER, setRoute, startApp, testDb } from '../../apps/gateway/test/helpers.ts';
import { ChatSession } from '../../packages/sdk-runner/src/chat-session.ts';
import { turnOf } from '../../packages/sdk-runner/src/chat-request.ts';

const main = 'claude-opus-5-5';
const outside = 'vendor/deep-model-511';
const live = 'qwen/Qwen-new:free';
const boss = 'user_01WORKERBOSS';
const guest = 'user_01WORKERGUEST';
const plain = 'user_01WORKERPLAIN';
const home = mkdtempSync(join(tmpdir(), 'metro-worker-catalog-'));
for (const key of Object.keys(process.env)) if (/^(ANTHROPIC|CLAUDE|METRO_|SDK_RUNNER_)/.test(key)) delete process.env[key];
Object.assign(process.env, {
  HOME: home, TMPDIR: home, METRO_AGENTS_DIR: join(home, 'agents'), SDK_RUNNER_CHECK_ROUTE: 'scripted', SDK_RUNNER_CHECK_PORT: String(randomInt(10000, 29998)),
  SDK_RUNNER_CHECK_MODEL: main, CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1', CLAUDE_CODE_GATEWAY_HINT_HEADERS: '1', ENABLE_TOOL_SEARCH: 'true',
});
const h = await import('./harness.ts');
assert(h.upstream !== null);
const seen = h.upstream.seen;
const held = await testDb();
const { db, client } = held;
const box = 'agent000001';
const chat = 'chat0000001';
const routed = 'anthropic01';
const extra = 'router00001';
let now = Date.now();
const data = Array.from({ length: 512 }, (_, index) => ({ id: `vendor/deep-model-${String(index)}`, created: 1000 - index }));
const foreign = { id: 'foreign0001', owner: 'org_01ELSEWHERE0000' };
let readForeign = false;
const catalog = (url: string, init?: RequestInit): Promise<Response> => {
  if (new Headers(init?.headers).get('x-api-key') === 'other-org') {
    readForeign = true;
    return Promise.resolve(Response.json({ data: [{ id: 'claude-foreign' }] }));
  }
  if (url.includes('/endpoints/zdr')) return Promise.resolve(Response.json({ data: [] }));
  if (url.includes('openrouter.ai/')) return Promise.resolve(Response.json({ data }));
  if (url.includes('anthropic.com/')) return Promise.resolve(Response.json({ data: [{ id: main }, { id: 'claude-extra' }] }));
  throw new Error('Unexpected provider');
};
await client.query("INSERT INTO organizations (id, slug, created_at, updated_at) VALUES ($1, 'workers', 'now', 'now')", [OWNER]);
const token = await addBox(db, box);
const created = new Date().toISOString();
const secret = sealModelSecret(MASTER, foreign, { kind: 'key', apiKey: 'other-org' });
await db.insert(modelConnections).values({ ...foreign, provider: 'anthropic', label: 'Foreign', model: '', secret, createdBy: boss, createdAt: created, updatedAt: created });
await addConnection(db, routed, 'anthropic', { kind: 'key', apiKey: 'standin' });
await addConnection(db, extra, 'openrouter', { kind: 'key', apiKey: 'standin' });
await setRoute(db, { primary: { connection: routed, model: main }, fallbacks: [] });
await client.query("INSERT INTO users (id, updated_at) VALUES ($1, 'now'), ($2, 'now')", [boss, plain]);
await client.query("INSERT INTO memberships (id, organization, user_id, role, created_at, updated_at) VALUES ('om_01CHATSEAT000000000000000A', $1, $2, 'admin', 0, 0), ('om_01CHATSEAT000000000000000B', $1, $3, 'member', 0, 0)", [OWNER, boss, plain]);
await client.query("INSERT INTO chats (id, owner, agent, created_by, title, created_at, updated_at) VALUES ($1, $2, $3, $4, 'sealed', 0, 0)", [chat, OWNER, box, boss]);
await client.query("INSERT INTO chat_members (chat, user_id, added_by, added_at, access, guest) VALUES ($1, $2, $3, 0, 'write', true)", [chat, guest, boss]);
const app = await startApp(db, { anthropicBase: h.UPSTREAM, openrouterBase: h.UPSTREAM }, catalog, () => now);
let user = boss;
h.serveAlso((req, res) => handleGatewayRelay(req, res, {
  url: app.base, token: () => token, identify: (key) => key === h.cfg.key, reregister: () => undefined, chatAskers: (id) => id === chat ? [user] : [],
}));
h.cfg.routeModels = [main];
const models = (at: number): string[] => seen.slice(at).filter((row) => row.worker).map((row) => row.model);
const prompt = (choice: string): string => `EXACT ${choice}`;

async function persistent(): Promise<void> {
  const agent = await h.boot(10_000_000);
  try {
    h.chat(h.LESS, 'BROWSE WORKERS');
    await h.until('a real worker_models result', () => seen.some((row) => row.searched), 20_000);
    assert(seen[0]?.catalog && !seen[0].searched && Object.keys(seen[0].workers).length === 0);
    await h.settled(500);
    h.chat(h.LESS, prompt(`openrouter:${outside}`));
    await h.until('off-route worker', () => models(0).length === 1, 20_000);
    assert.deepEqual(models(0), [outside]);
    await h.settled(500);
    h.say('verified', { path: 'persistent', catalog: data.length, upstream: outside });
    data.push({ id: live, created: 2000 });
    now += 3_600_001;
    h.chat(h.LESS, prompt(`openrouter:${live}`));
    await h.until('new provider model on the same session', () => models(0).length === 2, 20_000);
    assert.deepEqual(models(0), [outside, live]);
    await h.settled(500);
    h.say('verified', { path: 'same session after provider cache expiry', upstream: live });
  } finally {
    await agent.stop();
  }
}

async function check(choice: string, expected: string[], resume: string | null = null): Promise<string> {
  const at = seen.length;
  let session = '';
  let idle = false;
  const sdk = new ChatSession((line) => {
    if (line.t === 'session') session = line.id;
    if (line.t === 'idle') idle = true;
  }, undefined, { quietMs: 500 });
  const request = turnOf({ t: 'turn', id: 'msg', chat, prompt: prompt(choice), resume });
  assert(request !== null);
  const running = sdk.run(h.cfg, request);
  try {
    await h.until('chat idle', () => idle, 25_000);
    assert(seen[at]?.catalog && seen[at].model === main);
    assert(seen.length > at + 1);
    assert.deepEqual(models(at), expected);
    assert(session !== '');
    if (resume !== null) assert.equal(session, resume);
    h.say('verified', { path: resume === null ? 'chat' : 'resumed chat', choice, upstream: expected });
    return session;
  } finally {
    sdk.end();
    await running;
  }
}

try {
  await persistent();
  Object.assign(process.env, { CLAUDE_CONFIG_DIR: h.CLAUDE_DIR, ANTHROPIC_BASE_URL: `${h.BASE}/gateway`, ANTHROPIC_AUTH_TOKEN: h.cfg.key, ANTHROPIC_CUSTOM_HEADERS: `x-metro-key: ${h.cfg.key}` });
  const resume = await check(`openrouter:${outside}`, [outside]);
  await check('anthropic:claude-extra', ['claude-extra'], resume);
  await check(`openrouter:${live}`, [live]);
  await check('anthropic:claude-foreign', []);
  noteUsage(extra, { at: new Date().toISOString(), note: null, windows: [{ label: 'Weekly', used: 1, detail: null, resetAt: new Date(Date.now() + 60_000).toISOString() }] });
  await check(`openrouter:${outside}`, []);
  await client.query('UPDATE model_connections SET secret = NULL WHERE id = $1', [extra]);
  await check(`openrouter:${outside}`, []);
  await client.query('DELETE FROM model_connections WHERE id = $1', [extra]);
  await addConnection(db, 'router00002', 'openrouter', { kind: 'key', apiKey: 'standin' });
  await check(`openrouter:${outside}`, [outside]);
  user = plain;
  await check(`openrouter:${outside}`, []);
  user = guest;
  await check(`openrouter:${outside}`, []);
  assert.equal(readForeign, false);
} finally {
  h.close();
  await app.deps.calls.drain();
  await app.close();
  await held.close();
  rmSync(home, { recursive: true, force: true });
}
process.exit(0);
