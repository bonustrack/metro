import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { generateKeyPairSync } from 'node:crypto';
import { existsSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { RuntimeSessions, SessionLeft } from '@metro-labs/core/session-paths';
import { setBearerSessions } from '@metro-labs/http/api-http';
import { signChatTicket, textDigest, type ChatTicketClaims } from '@metro-labs/http/chat-ticket';
import { handleChatRequest } from '../src/chat/api.ts';
import { ChatFiles } from '../src/chat/files.ts';
import { ChatSessions, type ChatSessionStore, type StoredSession } from '../src/chat/sessions.ts';
import { moveOldChatSessions, OLD_FILE } from '../src/chat/sessions-move.ts';
import { ChatGate } from '../src/chat/tickets.ts';
import { rig, tick } from './chat-rig.ts';
import { serveApi, type Served } from './serve.ts';

const CHAT = 'chat0000001';
const OTHER = 'chat0000002';
const GONE = 'chat0000003';
const S1 = 'a7fb5be2-f586-40cd-a384-7121b757f759';
const S2 = 'b7fb5be2-f586-40cd-a384-7121b757f759';
const S3 = 'c7fb5be2-f586-40cd-a384-7121b757f759';
const CODEX = 'codex:01a29a44-6efc-7881-a6c2-700433952a95';
const AGY = 'agy:5e0c1d2a-0000-4000-8000-000000000001';

class Gone extends Error {}

class FakeMetro implements ChatSessionStore {
  readonly sessions = new Map<string, string>();
  readonly maps = new Map<string, RuntimeSessions>();
  readonly saves: [string, string][] = [];
  readonly lefts: (SessionLeft | null)[] = [];
  readonly gones = new Set<string>();
  reads = 0;
  failReads = 0;
  failSaves = 0;

  read(chat: string): Promise<StoredSession> {
    this.reads += 1;
    if (this.failReads > 0) {
      this.failReads -= 1;
      return Promise.reject(new Error('Metro could not reach api.metro.box. Try again.'));
    }
    if (this.gones.has(chat)) return Promise.reject(new Gone('no such chat for this agent'));
    return Promise.resolve({ session: this.sessions.get(chat) ?? null, sessions: this.maps.get(chat) ?? {} });
  }

  save(chat: string, session: string, left: SessionLeft | null): Promise<void> {
    if (this.failSaves > 0) {
      this.failSaves -= 1;
      return Promise.reject(new Error('Metro could not reach api.metro.box. Try again.'));
    }
    if (this.gones.has(chat)) return Promise.reject(new Gone('no such chat for this agent'));
    this.saves.push([chat, session]);
    this.lefts.push(left);
    this.sessions.set(chat, session);
    return Promise.resolve();
  }

  gone(err: unknown): boolean {
    return err instanceof Gone;
  }
}

const NO_PAUSE = (): Promise<void> => Promise.resolve();

describe("a chat's session, read from Metro", () => {
  test('a chat resumes the session Metro holds, read once since the start', async () => {
    const metro = new FakeMetro();
    metro.sessions.set(CHAT, S1);
    const sessions = new ChatSessions(metro);
    await sessions.load(CHAT);
    await sessions.load(CHAT);
    expect(sessions.of(CHAT)).toBe(S1);
    expect(sessions.chatOf(S1)).toBe(CHAT);
    expect(metro.reads).toBe(1);
  });

  test('a chat Metro holds no session for starts a new one, which goes to Metro', async () => {
    const metro = new FakeMetro();
    const sessions = new ChatSessions(metro);
    await sessions.load(CHAT);
    expect(sessions.of(CHAT)).toBeNull();
    sessions.keep(CHAT, S2);
    await tick();
    expect(metro.saves).toEqual([[CHAT, S2]]);
    expect(sessions.of(CHAT)).toBe(S2);
    expect(sessions.of(CHAT)).toBe(S2);
    sessions.keep(CHAT, '../not-a-session');
    expect(sessions.of(CHAT)).toBe(S2);
  });

  test('a read that fails refuses the message instead of starting a new session in place of the old one', async () => {
    const metro = new FakeMetro();
    metro.sessions.set(CHAT, S1);
    metro.failReads = 1;
    const sessions = new ChatSessions(metro);
    await expect(sessions.load(CHAT)).rejects.toMatchObject({ status: 503 });
    expect(() => sessions.begin(CHAT, 'claude', 'msg00000001')).toThrow('has not read');
    await sessions.load(CHAT);
    expect(sessions.of(CHAT)).toBe(S1);
  });

  test('a session Metro could not keep is saved again before the next message of its chat', async () => {
    const metro = new FakeMetro();
    const sessions = new ChatSessions(metro);
    await sessions.load(CHAT);
    metro.failSaves = 1;
    sessions.keep(CHAT, S2);
    await tick();
    expect(metro.saves).toEqual([]);
    await sessions.load(CHAT);
    await tick();
    expect(metro.saves).toEqual([[CHAT, S2]]);
  });
});

describe("a chat's session on each runtime", () => {
  test('a switch keeps the session it leaves with the first message it did not see, and a switch back resumes it from there', async () => {
    const metro = new FakeMetro();
    metro.sessions.set(CHAT, S1);
    const sessions = new ChatSessions(metro);
    await sessions.load(CHAT);
    expect(sessions.begin(CHAT, 'claude', 'msg00000001')).toEqual({ current: S1, resume: S1, from: null });
    expect(sessions.begin(CHAT, 'codex', 'msg00000002')).toEqual({ current: S1, resume: null, from: null });
    sessions.keep(CHAT, CODEX);
    await tick();
    expect(metro.saves).toEqual([[CHAT, CODEX]]);
    expect(metro.lefts).toEqual([{ session: S1, before: 'msg00000002' }]);
    expect(sessions.begin(CHAT, 'claude', 'msg00000005')).toEqual({ current: CODEX, resume: S1, from: 'msg00000002' });
    sessions.keep(CHAT, S1);
    await tick();
    expect(metro.lefts.at(-1)).toEqual({ session: CODEX, before: 'msg00000005' });
    expect(sessions.begin(CHAT, 'codex', 'msg00000009')).toEqual({ current: S1, resume: CODEX, from: 'msg00000005' });
    expect(sessions.begin(CHAT, 'agy', 'msg00000009')).toEqual({ current: S1, resume: null, from: null });
  });

  test('the sessions Metro holds for other runtimes are resumed, and one with no first unseen message never is', async () => {
    const metro = new FakeMetro();
    metro.sessions.set(CHAT, CODEX);
    metro.maps.set(CHAT, { codex: { session: CODEX, from: null }, claude: { session: S1, from: 'msg00000049' }, agy: { session: AGY, from: null } });
    const sessions = new ChatSessions(metro);
    await sessions.load(CHAT);
    expect(sessions.begin(CHAT, 'claude', 'msg00000053')).toEqual({ current: CODEX, resume: S1, from: 'msg00000049' });
    expect(sessions.begin(CHAT, 'agy', 'msg00000053')).toEqual({ current: CODEX, resume: null, from: null });
  });

  test('a session kept while the switch before it is still unsaved carries that switch to Metro', async () => {
    const metro = new FakeMetro();
    metro.sessions.set(CHAT, S1);
    const sessions = new ChatSessions(metro);
    await sessions.load(CHAT);
    sessions.begin(CHAT, 'codex', 'msg00000002');
    metro.failSaves = 1;
    sessions.keep(CHAT, CODEX);
    await tick();
    sessions.begin(CHAT, 'codex', 'msg00000003');
    sessions.keep(CHAT, 'codex:01a29a44-6efc-7881-a6c2-700433952a96');
    await tick();
    expect(metro.lefts).toEqual([{ session: S1, before: 'msg00000002' }]);
    expect(sessions.begin(CHAT, 'claude', 'msg00000004')).toMatchObject({ resume: S1, from: 'msg00000002' });
  });
});

describe('the old chat sessions file, moved to Metro once', () => {
  const dirs: string[] = [];
  const dirWith = (text: string | null): string => {
    const dir = mkdtempSync(join(tmpdir(), 'metro-chat-move-'));
    dirs.push(dir);
    if (text !== null) writeFileSync(join(dir, OLD_FILE), text);
    return dir;
  };
  const oldFile = (sessions: Record<string, string>): string => JSON.stringify({ version: 1, sessions, hidden: [S1, S2] });

  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  test('every entry Metro lacks is saved, one Metro holds is kept, a gone chat is dropped, then the file goes', async () => {
    const metro = new FakeMetro();
    metro.sessions.set(CHAT, S1);
    metro.gones.add(GONE);
    const dir = dirWith(oldFile({ [CHAT]: S3, [OTHER]: S2, [GONE]: S1, bad: S2, chat0000004: '../x' }));
    const sessions = new ChatSessions(metro);
    expect(await moveOldChatSessions(dir, sessions, NO_PAUSE)).toBe(true);
    expect(existsSync(join(dir, OLD_FILE))).toBe(false);
    expect(metro.saves).toEqual([[OTHER, S2]]);
    expect(sessions.of(CHAT)).toBe(S1);
    expect(sessions.chatOf(S2)).toBe(OTHER);
  });

  test('a failure keeps the file, and the next start moves what is left', async () => {
    const metro = new FakeMetro();
    const dir = dirWith(oldFile({ [CHAT]: S1, [OTHER]: S2 }));
    metro.failSaves = 1;
    expect(await moveOldChatSessions(dir, new ChatSessions(metro), NO_PAUSE)).toBe(false);
    expect(existsSync(join(dir, OLD_FILE))).toBe(true);
    expect(await moveOldChatSessions(dir, new ChatSessions(metro), NO_PAUSE)).toBe(true);
    expect(existsSync(join(dir, OLD_FILE))).toBe(false);
    expect(Object.fromEntries(metro.sessions)).toEqual({ [CHAT]: S1, [OTHER]: S2 });
  });

  test('a chat whose turn comes before the move ends resumes the session of the file, never a new one', async () => {
    const metro = new FakeMetro();
    metro.failReads = 1;
    const dir = dirWith(oldFile({ [CHAT]: S1 }));
    const sessions = new ChatSessions(metro);
    expect(await moveOldChatSessions(dir, sessions, NO_PAUSE)).toBe(false);
    await sessions.load(CHAT);
    expect(sessions.of(CHAT)).toBe(S1);
    expect(metro.saves).toEqual([[CHAT, S1]]);
  });

  test('an unreadable file, or a link in its place, stays as it is', async () => {
    const metro = new FakeMetro();
    const broken = dirWith('{not json');
    expect(await moveOldChatSessions(broken, new ChatSessions(metro), NO_PAUSE)).toBe(false);
    expect(existsSync(join(broken, OLD_FILE))).toBe(true);
    const linked = dirWith(null);
    const target = join(dirWith(oldFile({ [CHAT]: S1 })), OLD_FILE);
    symlinkSync(target, join(linked, OLD_FILE));
    expect(await moveOldChatSessions(linked, new ChatSessions(metro), NO_PAUSE)).toBe(false);
    expect(existsSync(join(linked, OLD_FILE))).toBe(true);
    expect(existsSync(target)).toBe(true);
    expect(metro.reads).toBe(0);
    expect(await moveOldChatSessions(dirWith(null), new ChatSessions(metro), NO_PAUSE)).toBe(false);
  });
});

describe('a chat turn and the session Metro holds', () => {
  const pair = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const signer = { kid: 'key-1', privateKey: pair.privateKey };
  const keys = { keyFor: (kid: string) => Promise.resolve(kid === 'key-1' ? pair.publicKey : null) };
  const OWNER = 'org_01TESTOWNER000000';
  const AGENT = 'agent000001';
  const ALICE = 'user_01ALICE';
  const ticketOf = (over: Partial<ChatTicketClaims> = {}): string =>
    signChatTicket(signer, { organization: OWNER, agent: AGENT, chat: CHAT, user: ALICE, name: 'Alice', email: 'alice@example.com', admin: false, act: 'send', message: 'msg00000001', digest: textDigest('Hello'), files: [], group: false, ...over });
  const metro = new FakeMetro();
  const chatSessions = new ChatSessions(metro);
  const made = rig({ sessions: chatSessions });
  let server: Served;
  let base = '';

  beforeAll(async () => {
    setBearerSessions(() => Promise.resolve({ subject: OWNER, userId: ALICE, sessionId: 's', role: 'member' }));
    const deps = { gate: new ChatGate({ keys, owner: () => OWNER, server: () => AGENT, now: () => Date.now() }), turns: made.turns, files: new ChatFiles(() => made.dir), waitMs: 200 };
    server = await serveApi((req, res) => handleChatRequest(req, res, deps));
    base = server.base;
  });

  afterAll(async () => {
    await server.close();
    setBearerSessions(null);
    rmSync(made.dir, { recursive: true, force: true });
  });

  const send = (ticket: string): Promise<Response> =>
    fetch(`${base}/api/chat/turns`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer alice' }, body: JSON.stringify({ ticket, text: 'Hello' }) });

  test('when Metro cannot answer, the message is refused with a clear error, nothing starts, and the same ticket works once Metro answers', async () => {
    metro.sessions.set(CHAT, S1);
    metro.failReads = 1;
    const ticket = ticketOf();
    const refused = await send(ticket);
    expect(refused.status).toBe(503);
    expect(((await refused.json()) as { error: string }).error).toContain("could not read this chat's session");
    expect(made.children).toHaveLength(0);
    expect((await send(ticket)).status).toBe(200);
    await tick();
    expect(made.children[0]?.sent[0]).toMatchObject({ t: 'turn', id: 'msg00000001', chat: CHAT, resume: S1 });
  });

  test('a chat Metro holds no session for starts with no session to resume', async () => {
    const ticket = ticketOf({ chat: OTHER, message: 'msg00000002' });
    expect((await send(ticket)).status).toBe(200);
    await tick();
    expect(made.children[1]?.sent[0]).toMatchObject({ t: 'turn', id: 'msg00000002', chat: OTHER, resume: null });
  });
});
