import { mkdtempSync } from 'node:fs';
import type { ChildProcessWithoutNullStreams } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setBearerSessions } from '../../packages/http/src/api-http.ts';
import { handleChatRequest, type ChatApiDeps } from '../../apps/daemon/src/chat/api.ts';
import { ChatFiles } from '../../apps/daemon/src/chat/files.ts';
import { ChatGate } from '../../apps/daemon/src/chat/tickets.ts';
import { ChatTurns } from '../../apps/daemon/src/chat/turns.ts';
import type { AgentKey } from '../../apps/daemon/src/connectors/agent-key.ts';
import { chatGone, postChatFollowUp, postChatReply, postChatRun, postLimited, replyRefused } from '../../apps/daemon/src/connectors/chat-reply.ts';
import { KeptSessions } from '../../apps/daemon/test/chat-rig.ts';
import { serve } from '../../apps/daemon/test/serve.ts';
import { ALICE, channels, type Channels, type Row } from '../../apps/api/test/channel-fixture.ts';
import { bearer, TEST_OWNER } from '../../apps/api/test/identity-helper.ts';
import { FakeModel, type ModelCall } from './model.ts';

const LATENCY_MS = Number(process.env.SIM_LATENCY_MS ?? 300);
const SIZES = (process.argv[2] ?? '1,4,30,100').split(',').map(Number);
const WAIT_MS = 120_000;
const AT_WORK = `SELECT agent AS what FROM chat_agents WHERE chat = $1 AND (run IS NOT NULL OR wake_at IS NOT NULL)
  UNION ALL SELECT id AS what FROM chat_messages WHERE chat = $1 AND role = 'user' AND CASE WHEN asked IS NULL THEN answered_by IS NULL ELSE jsonb_path_exists(asked, '$.* ? (@ == null)') END`;
const LEASES_OVER = 'UPDATE chat_agents SET wake_at = $1 WHERE run = ANY($2::text[]) AND wake_at > $1';
const BEHIND = `SELECT agent FROM chat_agents WHERE chat = $1 AND cursor < (SELECT max(seq) FROM chat_messages WHERE chat = $1 AND role = 'user')`;

const idOf = (n: number): string => `agent${String(n).padStart(6, '0')}`;
const nameOf = (n: number): string => `Agent ${String(n).padStart(3, '0')}`;

interface Step {
  step: string;
  runs: number;
  calls: number;
  rechecks: number;
  chars: number;
  posted: number;
  first: number | null;
  seconds: number;
  most: number;
}

interface Talk {
  id: string;
  message: string;
  text: string;
  sends: { agent: string; ticket: string; context?: string }[];
}

const speakersOf = (size: number): number => (size === 1 ? 0 : Math.min(size, Math.ceil(size / 10) + 1));

function draftOf(n: number, size: number): string | null {
  if (n > speakersOf(size)) return null;
  return n % 2 === 0 ? `Idea ${String(n)}: something only I know.` : 'The build is red because of the lockfile.';
}

const tenths = (ms: number): number => Math.round(ms / 100) / 10;

const tokenPayload = (header: string | undefined): Record<string, unknown> => JSON.parse(Buffer.from((header ?? '').split('.')[1] ?? '', 'base64url').toString('utf8')) as Record<string, unknown>;

interface Box {
  dir: string;
  deps: ChatApiDeps;
  models: FakeModel[];
  runs: string[];
  dead: boolean;
}

type Death = 'thinking' | 'stored';

const NEVER = new Promise<never>(() => undefined);

const isSave = ({ body }: RequestInit): boolean => typeof body === 'string' && (JSON.parse(body) as Record<string, unknown>).alive === undefined;

class World {
  readonly calls: ModelCall[] = [];
  readonly thinking = new Set<symbol>();
  most = 0;
  private death: Death | null = null;
  private readonly lost: string[] = [];
  private readonly boxes = new Map<string, Box>();
  private url = '';
  on!: Channels;

  constructor(readonly size: number) {}

  async open(): Promise<void> {
    const served = await serve((req, res) => {
      const box = this.boxes.get(String(req.headers['x-sim-agent']));
      if (box === undefined || !handleChatRequest(req, res, box.deps)) res.writeHead(404).end();
    });
    this.url = served.base;
    const agents = Object.fromEntries(Array.from({ length: this.size }, (_, at) => [idOf(at + 1), nameOf(at + 1)]));
    this.on = await channels({
      agents,
      serve: (call, init) => {
        this.boxes.get(call.agent)?.runs.push(call.run);
        return this.toBox(call.agent, call.path, init);
      },
    });
    Object.defineProperty(this.on.clock, 'now', { get: () => Date.now(), set: () => undefined });
    await this.on.reset();
    for (const agent of Object.keys(agents)) this.boxes.set(agent, this.box(agent));
  }

  toBox(agent: string, path: string, init: RequestInit): Promise<Response> {
    return fetch(`${this.url}${path}`, { ...init, headers: { ...(init.headers as Record<string, string>), 'x-sim-agent': agent } });
  }

  private async fromBox(box: Box, url: string, init: RequestInit): Promise<Response> {
    if (box.dead) return NEVER;
    const res = await fetch(url, init);
    if (this.death === 'stored' && res.ok && isSave(init)) this.die(box);
    return box.dead ? NEVER : res;
  }

  private die(box: Box): void {
    box.dead = true;
    for (const model of box.models) model.vanish();
  }

  async crash(chat: string, death: Death, text: string): Promise<string> {
    this.death = death;
    const { message } = await this.write(chat, text);
    const named = this.boxes.get(idOf(1));
    for (const until = Date.now() + WAIT_MS; named?.dead === false; await Bun.sleep(5)) check(`no server died (${death})`, Date.now() < until);
    this.death = null;
    this.restart();
    return message;
  }

  private restart(): void {
    for (const [agent, box] of [...this.boxes]) {
      this.die(box);
      this.lost.push(...box.runs);
      const next = this.box(agent, box.dir);
      this.boxes.set(agent, next);
      next.deps.turns.restore();
    }
  }

  private async endLeases(): Promise<void> {
    if (this.lost.length === 0) return;
    const { affectedRows = 0 } = await this.on.held.client.query(LEASES_OVER, [Date.now(), this.lost]);
    if (affectedRows > 0) this.on.dispatch.wake();
  }

  private box(agent: string, dir = mkdtempSync(join(tmpdir(), 'metro-sim-'))): Box {
    const { row, signing } = this.on.signing(agent);
    const key: AgentKey = { keyId: row.keyId, signingKey: row.signingKey, signing, enrollment: { server: agent, organization: TEST_OWNER, at: 'now' } };
    const api = { base: this.on.base, fetch: (url: string, init: RequestInit) => this.fromBox(box, url, init), now: () => Date.now() };
    const mind = {
      agent,
      speaks: draftOf(Number(agent.slice(5)), this.size),
      latencyMs: LATENCY_MS,
      called: (call: ModelCall) => {
        this.calls.push(call);
        const token = Symbol(agent);
        this.thinking.add(token);
        this.most = Math.max(this.most, this.thinking.size);
        setTimeout(() => this.thinking.delete(token), LATENCY_MS);
        if (this.death === 'thinking' && call.kind === 'answer') setTimeout(() => { for (const one of this.boxes.values()) this.die(one); }, LATENCY_MS / 2);
      },
    };
    const models: FakeModel[] = [];
    const turns = new ChatTurns({
      spawn: () => {
        const model = new FakeModel(mind);
        models.push(model);
        return model as unknown as ChildProcessWithoutNullStreams;
      },
      unfinished: join(dir, 'unfinished.json'),
      goOnMs: 10,
      signal: (child) => { (child as unknown as FakeModel).kill(); },
      sessions: new KeptSessions(),
      post: (saved) => postChatReply(saved, api, key),
      followUp: (saved) => postChatFollowUp(saved, api, key),
      run: (body) => postChatRun(body, api, key),
      refused: replyRefused,
      gone: chatGone,
      limited: postLimited,
      now: () => Date.now(),
      pause: (ms) => Bun.sleep(ms),
      graceMs: 50,
    });
    const gate = new ChatGate({ keys: this.on.ticketKeys, owner: () => TEST_OWNER, server: () => agent, now: () => Date.now() });
    const box: Box = { dir, deps: { gate, turns, files: new ChatFiles(() => dir), waitMs: 200 }, models, runs: [], dead: false };
    return box;
  }

  async handOver(talk: Talk): Promise<void> {
    const authorization = await bearer({ sub: ALICE, org_id: TEST_OWNER, role: 'member' });
    for (const { agent, ticket, context } of talk.sends) {
      const res = await this.toBox(agent, '/api/chat/turns', { method: 'POST', headers: { authorization, 'content-type': 'application/json' }, body: JSON.stringify({ ticket, text: talk.text, ...(context === undefined ? {} : { context }) }) });
      if (!res.ok) throw new Error(`the server of ${agent} answered ${String(res.status)}: ${await res.text()}`);
    }
  }

  async write(chat: string, text: string): Promise<Talk> {
    const { status, body } = await this.on.write(chat, text);
    if (status !== 200) throw new Error(`metro.box answered ${String(status)}: ${JSON.stringify(body)}`);
    const talk = { id: chat, message: (body.message as { id: string }).id, text, sends: body.sends as Talk['sends'] };
    await this.handOver(talk);
    return talk;
  }

  async rested(chat: string): Promise<void> {
    const until = Date.now() + WAIT_MS;
    for (let calm = 0; calm < 3; ) {
      await this.endLeases();
      const { rows } = await this.on.held.client.query(AT_WORK, [chat]);
      if (Date.now() > until) throw new Error(`the chat never came to rest: ${JSON.stringify(rows)}`);
      calm = rows.length === 0 && this.thinking.size === 0 ? calm + 1 : 0;
      await Bun.sleep(20);
    }
  }

  async step(step: string, chat: string, act: () => Promise<unknown>): Promise<Step> {
    const runs = this.on.boxes.calls.length;
    const calls = this.calls.length;
    const said = (await this.said(chat)).length;
    this.most = 0;
    const began = Date.now();
    await act();
    await this.rested(chat);
    const seconds = tenths(Date.now() - began);
    const made = this.calls.slice(calls);
    const fresh = (await this.said(chat)).slice(said);
    const first = fresh.length === 0 ? null : tenths(Math.min(...fresh.map((row) => Number(row.at))) - began);
    return { step, runs: this.on.boxes.calls.slice(runs).filter((call) => call.path === '/api/chat/turns').length, calls: made.length, rechecks: made.filter((call) => call.kind === 'recheck').length, chars: made.reduce((sum, call) => sum + call.chars, 0), posted: fresh.length, first, seconds, most: this.most };
  }

  async said(chat: string): Promise<Row[]> {
    return (await this.on.rows(chat)).filter((row) => row.role === 'assistant');
  }
}

function check(what: string, met: boolean): void {
  if (!met) throw new Error(`the simulation is wrong: ${what}`);
}

const CRASHES: { name: string; death: Death }[] = [
  { name: 'every server dies while its agent thinks', death: 'thinking' },
  { name: 'every server dies as its answer is stored', death: 'stored' },
];

function checkCrash(rows: readonly Row[], before: number, message: string, name: string): void {
  const fresh = rows.slice(before);
  check(`${name}: the named agent did not answer exactly once`, fresh.filter((row) => row.replyTo === message).length === 1);
  const words = fresh.map((row) => `${row.agent ?? ''} ${row.reply?.parts[0]?.text ?? ''}`);
  check(`${name}: an agent posted twice`, new Set(words).size === words.length);
}

async function simulate(size: number): Promise<Step[]> {
  const world = new World(size);
  await world.open();
  const { on } = world;
  const first = await on.start('Hello');
  const chat = first.chat;
  await world.handOver({ id: chat, message: first.message, text: 'Hello', sends: [{ agent: idOf(1), ticket: String(first.answer.body.ticket) }] });
  await world.rested(chat);
  if (size > 1) check('the agents could not be added', (await on.api('PATCH', `/api/chats/${chat}`, { agents: Array.from({ length: size }, (_, at) => idOf(at + 1)), budget: 1000 })).status === 200);
  const steps = [await world.step('one question, no name', chat, () => world.write(chat, 'Question: why is the build red?'))];
  const words = (await world.said(chat)).map((row) => row.reply?.parts[0]?.text ?? '');
  if (size > 1) check('the same draft was posted twice', words.filter((text) => text.startsWith('The build is red')).length === 1);
  steps.push(await world.step('five notes in a row', chat, async () => {
    for (let n = 1; n <= 5; n += 1) await world.write(chat, `Note ${String(n)}`);
  }));
  const before = (await world.said(chat)).length;
  steps.push(await world.step('one agent named', chat, () => world.write(chat, `@${nameOf(1)} and you?`)));
  const answers = (await world.said(chat)).slice(before);
  check('the named agent did not answer exactly once', answers.filter((row) => row.agent === idOf(1) || size === 1).length === 1);
  if (size > 1) check('an agent has not read everything', (await on.held.client.query(BEHIND, [chat])).rows.length === 0);
  if (size > 1) {
    steps.push(await world.step('Stop all in the middle', chat, async () => {
      await world.write(chat, 'Question: and the tests?');
      await Bun.sleep(LATENCY_MS / 2);
      check('Stop all was refused', (await on.api('POST', `/api/chats/${chat}/stop`)).status === 200);
    }));
    check('something was posted after Stop all', steps.at(-1)?.posted === 0);
  }
  for (const { name, death } of CRASHES) {
    const said = (await world.said(chat)).length;
    let asked = '';
    steps.push(await world.step(name, chat, async () => {
      asked = await world.crash(chat, death, `Question: @${nameOf(1)}, is it still red (${name})?`);
    }));
    checkCrash(await world.said(chat), said, asked, name);
    if (size > 1) check(`${name}: an agent has not read everything`, (await on.held.client.query(BEHIND, [chat])).rows.length === 0);
  }
  const runs = on.boxes.calls.length;
  await Bun.sleep(LATENCY_MS * 3);
  check('a run started with nothing new to read', on.boxes.calls.length === runs);
  return steps;
}

setBearerSessions((req) => {
  const { sub, sid, role } = tokenPayload(req.headers.authorization);
  return Promise.resolve({ subject: TEST_OWNER, userId: String(sub), sessionId: String(sid), role: role === 'admin' ? 'admin' : 'member' });
});

const table: Record<string, string | number>[] = [];
for (const size of SIZES) for (const step of await simulate(size)) table.push({ agents: size, ...step });
process.stdout.write(`A model call takes ${String(LATENCY_MS)} ms here. "first" is the seconds until the first post, "most" the most model calls at the same time.\n`);
console.table(table);
process.exit(0);
