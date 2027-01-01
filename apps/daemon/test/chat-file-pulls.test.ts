import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { generateKeyPairSync } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ChatFile } from '@metro-labs/core/chat';
import { ApiError } from '@metro-labs/http/api-error';
import { setBearerSessions } from '@metro-labs/http/api-http';
import { signChatTicket, type ChatTicketClaims } from '@metro-labs/http/chat-ticket';
import type { ChatApiDeps } from '../src/chat/api.ts';
import { FilePulls } from '../src/chat/file-pulls.ts';
import { handleChatFileRequest } from '../src/chat/files-api.ts';
import { ChatFiles } from '../src/chat/files.ts';
import { ChatGate } from '../src/chat/tickets.ts';
import { runSessionTool, setSessionToolsHost } from '../src/mcp/session-tools.ts';
import { rig } from './chat-rig.ts';
import { serveApi, type Served } from './serve.ts';

const OWNER = 'org_01TESTOWNER000000';
const NOVA = 'agent000001';
const EMMA = 'agent000002';
const CHAT = 'chat0000001';
const pair = generateKeyPairSync('rsa', { modulusLength: 2048 });
const signer = { kid: 'key-1', privateKey: pair.privateKey };
const keys = { keyFor: (kid: string) => Promise.resolve(kid === 'key-1' ? pair.publicKey : null) };

const lending = (file: ChatFile, over: Partial<ChatTicketClaims> = {}): string =>
  signChatTicket(signer, { organization: OWNER, agent: NOVA, chat: CHAT, user: 'user_01ALICE', name: 'Metro', email: null, admin: false, act: 'file', message: null, digest: null, files: [file], group: false, ...over });

const home = mkdtempSync(join(tmpdir(), 'metro-chat-pulls-'));
const made = rig();
const servers: Served[] = [];
const asked: string[] = [];

interface Box {
  base: string;
  host: string;
  files: ChatFiles;
  pulls: FilePulls;
}

let answer: (chat: string, file: string) => Promise<Record<string, unknown>> = () => Promise.reject(new ApiError('no such file', 404));

async function box(agent: string): Promise<Box> {
  const files = new ChatFiles(() => join(home, agent));
  const pulls = new FilePulls({
    files,
    ask: (chat, file) => {
      asked.push(`${agent} ${file}`);
      return answer(chat, file);
    },
  });
  const deps: ChatApiDeps = { gate: new ChatGate({ keys, owner: () => OWNER, server: () => agent, now: () => Date.now() }), turns: made.turns, files, pulls };
  const server = await serveApi((req, res) => handleChatFileRequest(req, res, deps));
  servers.push(server);
  return { base: server.base, host: new URL(server.base).host, files, pulls };
}

let nova: Box;
let emma: Box;

beforeAll(async () => {
  setBearerSessions((req) => Promise.resolve(req.headers.authorization === 'Bearer alice' ? { subject: OWNER, userId: 'user_01ALICE', sessionId: 's', role: 'member' } : null));
  nova = await box(NOVA);
  emma = await box(EMMA);
});

beforeEach(() => {
  asked.length = 0;
  setSessionToolsHost(null);
});

afterAll(async () => {
  for (const server of servers) await server.close();
  setBearerSessions(null);
  setSessionToolsHost(null);
  rmSync(made.dir, { recursive: true, force: true });
  rmSync(home, { recursive: true, force: true });
});

const shared = (text: string): Promise<ChatFile> => nova.files.store({ chat: CHAT, message: 'msg00000001', name: 'report.txt', type: 'text/plain', bytes: Buffer.from(text) });
const lend = (file: ChatFile, ...tickets: string[]): void => {
  answer = () => Promise.resolve({ message: 'msg00000001', file, sources: tickets.map((ticket) => ({ host: nova.host, ticket })) });
};
const get = (at: Box, id: string, ticket: string, who: string | null = null): Promise<Response> =>
  fetch(`${at.base}/api/chat/files/${CHAT}/${id}`, { headers: { 'x-metro-chat-ticket': ticket, ...(who === null ? {} : { authorization: `Bearer ${who}` }) } });

describe('a file one agent has and another needs', () => {
  test('is fetched once from the server that has it, however many ask, and then kept', async () => {
    const file = await shared('the numbers');
    lend(file, lending(file));
    const [first, second] = await Promise.all([emma.pulls.get(CHAT, file.id), emma.pulls.get(CHAT, file.id)]);
    expect(first?.path).toBe(second?.path ?? '');
    expect(first?.path.startsWith(join(home, EMMA))).toBe(true);
    expect(readFileSync(first?.path ?? '', 'utf8')).toBe('the numbers');
    await emma.pulls.get(CHAT, file.id);
    expect(asked).toEqual([`${EMMA} ${file.id}`]);
  });

  test('comes from the next server when the first one refuses, and is nowhere when none has it', async () => {
    const file = await shared('second try');
    lend(file, 'not.a.ticket', lending(file));
    expect((await emma.pulls.get(CHAT, file.id))?.size).toBe(10);
    const gone: ChatFile = { ...file, id: 'file0000009' };
    lend(gone, lending(gone));
    expect(await emma.pulls.get(CHAT, gone.id)).toBeNull();
    answer = () => Promise.reject(new ApiError('no such file', 404));
    expect(await emma.pulls.get(CHAT, 'file0000008')).toBeNull();
  });

  test('is not kept when its size is not the one metro.box said', async () => {
    const file = await shared('eleven char');
    lend({ ...file, size: 3 }, lending(file));
    expect(await emma.pulls.get(CHAT, file.id)).toBeNull();
    expect(emma.files.find(CHAT, file.id)).toBeNull();
  });

  test('opens on the page through any server of the chat', async () => {
    const file = await shared('for the page');
    lend(file, lending(file));
    const view = lending(file, { agent: EMMA, act: 'view', files: [] });
    const res = await get(emma, file.id, view, 'alice');
    expect(res.status).toBe(200);
    expect(await res.text()).toBe('for the page');
  });

  test('reaches the agent through session_read, in this chat only', async () => {
    const file = await shared('for the agent');
    lend(file, lending(file));
    setSessionToolsHost({ chatOf: () => CHAT, call: () => Promise.reject(new Error('not asked')), deliver: () => Promise.resolve(true), file: async (chat, id) => (await emma.pulls.get(chat, id))?.path ?? null });
    const read = async (args: Record<string, unknown>, askers = ['user_01ALICE']): Promise<string> => (await runSessionTool('session_read', args, 'stream00001', askers)).content.map((part) => part.text).join('');
    expect(await read({ chat: 'this', file: file.id }, [])).toContain(`The file is at ${join(home, EMMA, CHAT, `${file.id}.txt`)}`);
    expect(await read({ chat: 'chat0000002', file: file.id })).toContain('Only a file of this chat');
    answer = () => Promise.reject(new ApiError('no such file', 404));
    expect(await read({ chat: 'this', file: 'file0000007' })).toContain('not here');
  });
});

describe('a ticket that lends a file', () => {
  test('opens that one file on that one server, and never makes it ask for the file itself', async () => {
    const file = await shared('lent');
    expect(await (await get(nova, file.id, lending(file))).text()).toBe('lent');
    expect((await get(nova, 'file0000005', lending({ ...file, id: 'file0000005' }))).status).toBe(404);
    expect(asked).toEqual([]);
    expect((await get(nova, 'file0000005', lending(file))).status).toBe(403);
    expect((await get(nova, file.id, lending(file, { chat: 'chat0000002' }))).status).toBe(403);
    expect((await get(nova, file.id, lending(file, { agent: EMMA }))).status).toBe(403);
    expect((await get(nova, file.id, lending(file, { organization: 'org_01TESTOTHER000000' }))).status).toBe(403);
  });

  test('is no way in for a page or an upload, and no other ticket works without a sign-in', async () => {
    const file = await shared('closed');
    expect((await get(nova, file.id, lending(file), 'alice')).status).toBe(403);
    expect((await get(nova, file.id, lending(file, { act: 'view', files: [] }))).status).toBe(401);
    const upload = await fetch(`${nova.base}/api/chat/files/msg00000001/${file.id}`, { method: 'PUT', headers: { authorization: 'Bearer alice', 'x-metro-chat-ticket': lending(file) }, body: 'closed' });
    expect(upload.status).toBe(403);
  });
});
