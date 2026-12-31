import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ensureLocalAgent, localListAgents, localOwner, setLocalOwner } from '../src/agents/file-admin.ts';
import { approvalAgentOf, approvalLinkOf, setApprovalAgent } from '../src/approvals/link.ts';
import { expirePrompts, pendingPrompts } from '../src/approvals/pending.ts';
import { newAgentKey, readAgentKey, saveAgentKey } from '../src/connectors/agent-key.ts';
import { MCP_INSTRUCTIONS } from '../src/mcp/instructions.ts';
import { asked, ChatsRig, LINE, OTHER_LINE, told } from './chats-rig.ts';
import { settle, waitFor } from './wait.ts';

const ORG = 'org_01RELAYOWNER00000';
const ROW = 'row00000001';
const rig = new ChatsRig();

const linkOf = (id: string): string => `https://metro.box/#/${ORG}/${ROW}/approvals/${id}`;

const answered = (requestId: string, behavior: string): boolean =>
  rig.raw().includes(`"method":"notifications/claude/channel/permission","params":{"request_id":"${requestId}","behavior":"${behavior}"}`);

describe('a Claude Code permission prompt relayed by metro', () => {
  beforeAll(async () => {
    await rig.start();
    await rig.chat(LINE, 'hello agent');
  });

  beforeEach(() => {
    rig.reset();
  });

  afterEach(() => rig.unlink());

  afterAll(() => rig.stop());

  test('posts one link to the chat it came from, never its arguments, and only metro.box answers it', async () => {
    await rig.ask('abcde', { command: 'echo hello there' });
    await waitFor(() => rig.says().length === 1);
    expect(rig.says()).toEqual([asked('abcde', LINE, 'Bash')]);
    expect((await rig.pageCall('GET', '')).body.approvals).toEqual([expect.objectContaining({ id: 'abcde', tool: 'Bash', line: LINE, preview: JSON.stringify({ command: 'echo hello there' }) })]);
    await rig.chat(LINE, 'yes abcde');
    await settle(50);
    expect(answered('abcde', 'allow')).toBe(false);
    expect(await rig.answer('abcde', 'allow')).toBe(200);
    await waitFor(() => answered('abcde', 'allow'));
    expect(pendingPrompts()).toEqual([]);
    await waitFor(() => rig.says().length === 2);
    expect(rig.says()[1]).toEqual(told('abcde', 'approved'));
  });

  test('stays on metro.box only, with no post, while live messages are off', async () => {
    rig.live(false);
    try {
      expect(await rig.ask('bcdek', { command: 'quiet' })).toBeUndefined();
      expect((await rig.pageCall('GET', '')).body.approvals).toEqual([expect.objectContaining({ id: 'bcdek', line: null })]);
      expect(await rig.answer('bcdek', 'allow')).toBe(200);
      await waitFor(() => answered('bcdek', 'allow'));
      await settle(50);
      expect(rig.says()).toEqual([]);
    } finally {
      rig.live(true);
    }
  });

  test('is listed on the page and answered from it, once, and the chat is told', async () => {
    await rig.ask('bcdef', { command: 'second' });
    expect((await rig.pageCall('POST', '/bcdef', { decision: 'maybe' })).status).toBe(400);
    expect(await rig.answer('bcdef', 'deny')).toBe(200);
    await waitFor(() => answered('bcdef', 'deny'));
    expect(await rig.answer('bcdef', 'allow')).toBe(404);
    await waitFor(() => rig.says().length === 2);
    expect(rig.says()).toEqual([asked('bcdef', LINE, 'Bash'), told('bcdef', 'denied')]);
  });

  test('is refused after the time to live, with a deny Claude Code understands', async () => {
    await rig.ask('cdefg', { command: 'late' });
    expect(await expirePrompts(Date.now())).toBe(0);
    expect(await expirePrompts(Date.now() + 25 * 3_600_000)).toBe(1);
    await waitFor(() => answered('cdefg', 'deny'));
    expect(pendingPrompts()).toEqual([]);
    await waitFor(() => rig.says().length === 2);
    expect(rig.says()[1]).toEqual(told('cdefg', 'expired'));
  });

  test('is dropped once the call it asked about reaches the daemon, and only the real call settles it', async () => {
    const call = (args: Record<string, unknown>): Promise<string> => rig.post({ id: 9, method: 'tools/call', params: { name: 'tool_search', arguments: args } });
    await rig.ask('defgh', { query: 'gmail', limit: 3 }, 'mcp__metro__tool_search');
    await call({ query: 'gmail', limit: 4 });
    await call({ query: 'gmail' });
    expect(pendingPrompts().map((p) => p.requestId)).toEqual(['defgh']);
    await call({ limit: 3, query: 'gmail' });
    expect(pendingPrompts()).toEqual([]);
  });

  test('goes to the last chat the agent heard from', async () => {
    await rig.chat(OTHER_LINE, 'hi from the other chat');
    expect(await rig.ask('ghijk', { command: 'one' })).toBe(OTHER_LINE);
    await rig.chat(LINE, 'back on the first chat');
    expect(await rig.ask('hijkm', { command: 'two' })).toBe(LINE);
    await waitFor(() => rig.says().length === 2);
    expect(rig.says()).toEqual([asked('ghijk', OTHER_LINE, 'Bash'), asked('hijkm', LINE, 'Bash')]);
  });

  test('a tool name that is not a plain word is never sent to the chat', async () => {
    await rig.ask('jkmnp', {}, 'Bash\nhttps://evil.example');
    await waitFor(() => rig.says().length === 1);
    expect(rig.says()).toEqual([asked('jkmnp')]);
  });
});

test('the server instructions fit the 2048 characters Claude Code keeps, and say approvals happen only on metro.box', () => {
  expect(MCP_INSTRUCTIONS.length).toBeLessThanOrEqual(2048);
  expect(MCP_INSTRUCTIONS).toContain('Approvals happen only on metro.box; a reply in chat never approves.');
  expect(MCP_INSTRUCTIONS).toContain('never post it again or send a message only to say it waits');
});

describe('the link names the metro.box row the box enrolled as', () => {
  const dir = mkdtempSync(join(tmpdir(), 'metro-approval-link-'));
  const linkFrom = (): string => {
    setApprovalAgent(() => approvalAgentOf(localOwner(dir), readAgentKey(dir)?.enrollment));
    return approvalLinkOf('jkmnp');
  };

  afterAll(() => {
    setApprovalAgent(() => ({ owner: ORG, agent: ROW }));
    rmSync(dir, { recursive: true, force: true });
  });

  test('with no organization yet it is metro.box itself', () => {
    expect(linkFrom()).toBe('https://metro.box');
  });

  test('before enrollment it is the organization agent list, never the local agent id', () => {
    setLocalOwner(ORG, dir);
    expect(ensureLocalAgent(dir)).toBe('created');
    const [local] = localListAgents(dir);
    expect(linkFrom()).toBe(`https://metro.box/#/${ORG}/agents`);
    expect(linkFrom()).not.toContain(local?.id ?? '');
  });

  test('once enrolled it is the row, and enrolled with another organization it is the list again', () => {
    const key = newAgentKey();
    saveAgentKey(key, { server: ROW, organization: ORG, at: new Date().toISOString() }, dir);
    expect(linkFrom()).toBe(linkOf('jkmnp'));
    saveAgentKey(key, { server: ROW, organization: 'org_01SOMEONEELSE0000', at: new Date().toISOString() }, dir);
    expect(linkFrom()).toBe(`https://metro.box/#/${ORG}/agents`);
  });
});
