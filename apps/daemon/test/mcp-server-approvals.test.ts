import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expirePrompts, forgetAllPrompts, pendingPrompts } from '../src/approvals/pending.ts';
import { forgetServerApprovals } from '../src/mcp/server-approvals.ts';
import { announcedLine, forgetAnnounced, setAnnouncedFile } from '../src/mcp-server/announced.ts';
import { chatCallAnswered, forgetChatMarks, markChatCalls, setChatMarksFile } from '../src/mcp-server/chat-marks.ts';
import { stopMcpServer } from '../src/mcp-server/link.ts';
import { asked, ChatsRig, LINE, OTHER_LINE, told } from './chats-rig.ts';
import { settle, waitFor } from './wait.ts';

const rig = new ChatsRig();
const approvalsSeen = (): number => rig.fake.seen.filter((s) => s.path === '/v1/approvals').length;

beforeAll(async () => {
  await rig.start();
  await rig.chat(LINE, 'hello agent');
});

beforeEach(() => {
  rmSync(rig.announcedFile, { force: true });
  rig.reset();
});

afterEach(() => rig.unlink());

afterAll(() => rig.stop());

describe('an approval asked by mcp.metro.box', () => {
  test('is posted to the chat as a link, listed on the page, answered there, sent back, and told to the agent', async () => {
    await rig.arrives('abcde');
    const polls = approvalsSeen();
    await waitFor(() => approvalsSeen() >= polls + 3);
    expect(pendingPrompts().map((p) => p.requestId)).toEqual(['abcde']);
    expect(rig.says()).toEqual([asked('abcde', LINE, 'update_page')]);
    expect(JSON.stringify(rig.says())).not.toContain('Weekly notes');
    const listed = await rig.pageCall('GET', '');
    expect(listed.body.approvals).toEqual([expect.objectContaining({ id: 'abcde', tool: 'notion.update_page', line: LINE, preview: JSON.stringify({ page_id: 'p1', title: 'Weekly notes' }) })]);
    expect(listed.body.approvals).toEqual([expect.not.objectContaining({ requestedBy: expect.anything() })]);

    await rig.chat(LINE, 'yes abcde');
    await settle(50);
    expect(rig.fake.answers).toEqual([]);
    expect(pendingPrompts().map((p) => p.requestId)).toEqual(['abcde']);

    expect(await rig.answer('abcde', 'allow')).toBe(200);
    await waitFor(() => rig.raw().includes('Approved: notion.update_page (abcde)'));
    expect(rig.fake.answers).toEqual([{ id: 'abcde', decision: 'allow' }]);
    expect(rig.raw()).toContain('Approved: notion.update_page (abcde). Call tool_call again with the same arguments and approval: \\"abcde\\".');
    expect(rig.raw()).toContain('"from":"metro://metro"');
    expect(pendingPrompts()).toEqual([]);
    await waitFor(() => rig.says().length === 2);
    expect(rig.says()[1]).toEqual(told('abcde', 'approved'));
  });

  test('the page names the connector as metro.box does, and falls back to the key', async () => {
    await rig.arrives('bcdef', { connector: 'gmail-work', connectorName: 'Gmail (work)', tool: 'draft' });
    expect((await rig.pageCall('GET', '')).body.approvals).toEqual([expect.objectContaining({ id: 'bcdef', tool: 'gmail-work.draft', description: 'Gmail (work)' })]);
    await rig.arrives('cdefg', { connector: 'gmail-work', tool: 'send' });
    expect(pendingPrompts().find((p) => p.requestId === 'cdefg')?.description).toBe('gmail-work');
    await waitFor(() => rig.says().length === 2);
    expect(rig.says()).toEqual([asked('bcdef', LINE, 'draft'), asked('cdefg', LINE, 'send')]);
  });

  test('asked with an access key: posted in no chat, listed on the page with the key as the asker, answered there and sent back, and the agent is not told', async () => {
    await rig.arrives('pqrst', { origin: 'key', keyLabel: 'Laptop' });
    const polls = approvalsSeen();
    await waitFor(() => approvalsSeen() >= polls + 2);
    expect(rig.says()).toEqual([]);
    expect(announcedLine('pqrst')).toBeUndefined();
    expect((await rig.pageCall('GET', '')).body.approvals).toEqual([expect.objectContaining({ id: 'pqrst', tool: 'notion.update_page', line: null, requestedBy: 'access key "Laptop"' })]);
    expect(await rig.answer('pqrst', 'allow')).toBe(200);
    await waitFor(() => rig.fake.answers.length === 1);
    expect(rig.fake.answers).toEqual([{ id: 'pqrst', decision: 'allow' }]);
    await rig.chat(LINE, 'after the key approval');
    await settle(100);
    expect(rig.raw()).not.toContain('(pqrst)');
    expect(pendingPrompts()).toEqual([]);

    await rig.arrives('qrstv', { origin: 'key' });
    expect((await rig.pageCall('GET', '')).body.approvals).toEqual([expect.objectContaining({ id: 'qrstv', requestedBy: 'an access key' })]);
    expect(await rig.answer('qrstv', 'deny')).toBe(200);
    await waitFor(() => rig.fake.answers.length === 2);
    await rig.arrives('rstvx', { origin: 'key', keyLabel: 'Lap\ntop "x"' });
    expect((await rig.pageCall('GET', '')).body.approvals).toEqual([expect.objectContaining({ id: 'rstvx', requestedBy: 'access key "Laptop "x""' })]);
    expect(await expirePrompts(Date.now() + 25 * 3_600_000)).toBe(1);
    await waitFor(() => rig.fake.answers.length === 3);
    expect(rig.fake.answers.slice(1)).toEqual([{ id: 'qrstv', decision: 'deny' }, { id: 'rstvx', decision: 'deny' }]);
    await settle(100);
    expect(rig.says()).toEqual([]);
    expect(rig.raw()).not.toContain('(qrstv)');
    expect(rig.raw()).not.toContain('(rstvx)');
  });

  test('asked by a metro.box chat: posted in no chat, listed on the page for the person who asked, answered there and sent back, the agent session never told, even after a restart', async () => {
    const file = join(rig.dir, 'chat-approvals.json');
    setChatMarksFile(file);
    markChatCalls({ calls: [{ tool: 'notion.update_page', arguments: { title: 'Weekly notes', page_id: 'p1' } }] }, ['user_01ALICE']);
    expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(readFileSync(file, 'utf8')).not.toContain('Weekly notes');
    await rig.arrives('vwxyz', { origin: 'box' });
    expect((await rig.pageCall('GET', '', undefined, 'user_01ALICE')).body.approvals).toEqual([expect.objectContaining({ id: 'vwxyz', tool: 'notion.update_page', line: null })]);
    await stopMcpServer();
    forgetAllPrompts();
    forgetServerApprovals();
    forgetChatMarks();
    setChatMarksFile(file);
    rig.link();
    await rig.arrives('vwxyz', { origin: 'box' });
    expect((await rig.pageCall('GET', '')).body.approvals).toEqual([]);
    expect(await rig.answer('vwxyz', 'allow', 'user_01ALICE')).toBe(200);
    await waitFor(() => rig.fake.answers.length === 1);
    await rig.chat(LINE, 'after the chat approval');
    await settle(100);
    expect(rig.says()).toEqual([]);
    expect(rig.raw()).not.toContain('(vwxyz)');
    await rig.arrives('wxyzb', { origin: 'box', preview: JSON.stringify({ page_id: 'p2', title: 'Weekly notes' }) });
    await waitFor(() => rig.says().length === 1);
    expect(rig.says()[0]).toEqual(asked('wxyzb', LINE, 'update_page'));
    const flying = markChatCalls({ calls: [{ tool: 'notion.update_page', arguments: { page_id: 'p1', title: 'Weekly notes' } }] }, ['user_01ALICE']);
    await rig.arrives('xyzbc', { origin: 'box', connector: 'notion-work' });
    await waitFor(() => rig.says().length === 2);
    await rig.arrives('yzbcd', { origin: 'box' });
    chatCallAnswered(flying, ['user_01ALICE'], ['yzbcd']);
    await rig.arrives('zbcde', { origin: 'box' });
    await waitFor(() => rig.says().length === 3);
    expect(rig.says().slice(1)).toEqual([asked('xyzbc', LINE, 'update_page'), asked('zbcde', LINE, 'update_page')]);
    forgetChatMarks();
  });

  test('asked with an access key and already posted in a chat by an older version: held on no chat, so no confirmation goes there', async () => {
    const file = rig.announcedFile;
    writeFileSync(file, JSON.stringify({ version: 1, announced: { stvwx: { line: LINE, at: Date.now() - 60_000 } } }));
    forgetAnnounced();
    setAnnouncedFile(file);
    await rig.arrives('stvwx', { origin: 'key' });
    expect((await rig.pageCall('GET', '')).body.approvals).toEqual([expect.objectContaining({ id: 'stvwx', line: null })]);
    expect(await rig.answer('stvwx', 'allow')).toBe(200);
    await waitFor(() => rig.fake.answers.length === 1);
    await settle(100);
    expect(rig.says()).toEqual([]);
  });

  test('asked by this agent\'s own session (origin box) is told to the agent as before', async () => {
    await rig.arrives('rstvw', { origin: 'box' });
    await waitFor(() => rig.says().length === 1);
    expect(rig.says()[0]).toEqual(asked('rstvw', LINE, 'update_page'));
    expect((await rig.pageCall('GET', '')).body.approvals).toEqual([expect.not.objectContaining({ requestedBy: expect.anything() })]);
    expect(await rig.answer('rstvw', 'deny')).toBe(200);
    await waitFor(() => rig.raw().includes('Denied: notion.update_page (rstvw).'));
    expect(rig.fake.answers).toEqual([{ id: 'rstvw', decision: 'deny' }]);
  });

  test('announced once survives a restart: the server sends it again, it is held again on its first chat, and never posted twice', async () => {
    const file = rig.announcedFile;
    await rig.arrives('kmnpq');
    await waitFor(() => announcedLine('kmnpq') === LINE);
    expect(rig.says()).toHaveLength(1);
    expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({ version: 1, announced: { kmnpq: { line: LINE, at: expect.any(Number) } } });

    await stopMcpServer();
    forgetAllPrompts();
    forgetServerApprovals();
    forgetAnnounced();
    setAnnouncedFile(file);
    rig.fake.seen = [];
    rig.link();
    await waitFor(() => pendingPrompts().some((p) => p.requestId === 'kmnpq'));
    const polls = approvalsSeen();
    await waitFor(() => approvalsSeen() >= polls + 3);
    expect(rig.says()).toEqual([]);
    expect((await rig.pageCall('GET', '')).body.approvals).toEqual([expect.objectContaining({ id: 'kmnpq', line: LINE })]);

    expect(await rig.answer('kmnpq', 'allow')).toBe(200);
    await waitFor(() => rig.raw().includes('Approved: notion.update_page (kmnpq)'));
    expect(rig.fake.answers).toEqual([{ id: 'kmnpq', decision: 'allow' }]);
    await waitFor(() => rig.says().length === 1);
    expect(rig.says()).toEqual([told('kmnpq', 'approved')]);
  });

  test('held again on the chat it was announced in, where the confirmation goes, even when the last chat moved', async () => {
    const file = rig.announcedFile;
    writeFileSync(file, JSON.stringify({ version: 1, announced: { mnpqr: { line: OTHER_LINE, at: Date.now() - 60_000 } } }));
    forgetAnnounced();
    setAnnouncedFile(file);
    await rig.arrives('mnpqr');
    expect(rig.says()).toEqual([]);
    expect((await rig.pageCall('GET', '')).body.approvals).toEqual([expect.objectContaining({ id: 'mnpqr', line: OTHER_LINE })]);
    expect(await rig.answer('mnpqr', 'allow')).toBe(200);
    await waitFor(() => rig.fake.answers.length === 1);
    expect(rig.fake.answers).toEqual([{ id: 'mnpqr', decision: 'allow' }]);
    await waitFor(() => rig.says().length === 1);
    expect(rig.says()).toEqual([told('mnpqr', 'approved', OTHER_LINE)]);
  });

  test('an announcement older than a day is forgotten, so the approval is posted again', async () => {
    const file = rig.announcedFile;
    writeFileSync(file, JSON.stringify({ version: 1, announced: { npqrs: { line: LINE, at: Date.now() - 25 * 3_600_000 } } }));
    forgetAnnounced();
    setAnnouncedFile(file);
    expect(announcedLine('npqrs')).toBeUndefined();
    await rig.arrives('npqrs');
    await waitFor(() => rig.says().length === 1);
    expect(rig.says()).toEqual([asked('npqrs', LINE, 'update_page')]);
  });

  test('answered on the page is sent back, confirmed in the chat, and told to the agent', async () => {
    await rig.arrives('bcdef');
    expect(await rig.answer('bcdef', 'deny')).toBe(200);
    await waitFor(() => rig.raw().includes('Denied: notion.update_page (bcdef).'));
    expect(rig.fake.answers).toEqual([{ id: 'bcdef', decision: 'deny' }]);
    await waitFor(() => rig.says().length === 2);
    expect(rig.says()).toEqual([asked('bcdef', LINE, 'update_page'), told('bcdef', 'denied')]);
    expect(await rig.answer('bcdef', 'allow')).toBe(404);
  });

  test('left unanswered for a day is denied, sent back and confirmed in the chat', async () => {
    await rig.arrives('cdefg');
    expect(await expirePrompts(Date.now() + 25 * 3_600_000)).toBe(1);
    await waitFor(() => rig.raw().includes('Denied: notion.update_page (cdefg).'));
    expect(rig.fake.answers).toEqual([{ id: 'cdefg', decision: 'deny' }]);
    await waitFor(() => rig.says().length === 2);
    expect(rig.says().at(-1)).toEqual(told('cdefg', 'expired'));
  });

  test('an answer the server no longer knows (404) is not retried and the agent is not told', async () => {
    rig.fake.reply = (path) => (path === '/v1/approvals/answer' ? { status: 404, body: { error: 'no such approval' } } : null);
    await rig.arrives('defgh');
    rig.fake.pending = [];
    expect(await rig.answer('defgh', 'allow')).toBe(200);
    await waitFor(() => rig.fake.seen.some((s) => s.path === '/v1/approvals/answer'));
    await settle(200);
    expect(rig.fake.seen.filter((s) => s.path === '/v1/approvals/answer')).toHaveLength(1);
    expect(rig.raw()).not.toContain('(defgh)');
  });

  test('an answer that fails is retried until the server takes it, and the agent is told once', async () => {
    rig.fake.reply = (path, count) => (path === '/v1/approvals/answer' && count <= 2 ? { status: 503, body: { error: 'busy' } } : null);
    await rig.arrives('efghk');
    expect(await rig.answer('efghk', 'allow')).toBe(200);
    await waitFor(() => rig.raw().includes('Approved: notion.update_page (efghk)'));
    expect(rig.fake.seen.filter((s) => s.path === '/v1/approvals/answer')).toHaveLength(3);
    expect(rig.fake.answers).toEqual([{ id: 'efghk', decision: 'allow' }]);
    await settle(100);
    expect(rig.raw().split('Approved: notion.update_page (efghk)')).toHaveLength(2);
  });

  test('stays on metro.box only while live messages are off, and the agent is still told on its last chat once they are back', async () => {
    rig.live(false);
    try {
      await rig.arrives('fghkm');
      expect(rig.says()).toEqual([]);
      expect((await rig.pageCall('GET', '')).body.approvals).toEqual([expect.objectContaining({ id: 'fghkm', line: null })]);
    } finally {
      rig.live(true);
    }
    expect(await rig.answer('fghkm', 'allow')).toBe(200);
    await waitFor(() => rig.raw().includes('Approved: notion.update_page (fghkm)'));
    expect(rig.says()).toEqual([]);
  });

  test('a poll that fails is tried again with a growing pause, then the relay goes on', async () => {
    await stopMcpServer();
    rig.fake.seen = [];
    rig.fake.reply = (path, count) => (path === '/v1/approvals' && count <= 3 ? { status: 500, body: { error: 'down' } } : null);
    rig.link();
    await waitFor(() => approvalsSeen() >= 5);
    const times = rig.fake.seen.filter((s) => s.path === '/v1/approvals').map((s) => s.at);
    const gaps = times.slice(1, 4).map((at, i) => at - (times[i] ?? at));
    expect(gaps[0]).toBeGreaterThanOrEqual(15);
    expect(gaps[1]).toBeGreaterThanOrEqual(35);
    expect(gaps[2]).toBeGreaterThanOrEqual(75);
    await rig.arrives('ghkmn');
    await waitFor(() => rig.says().length === 1);
    expect(rig.says()).toEqual([asked('ghkmn', LINE, 'update_page')]);
  });

  test('a long preview never reaches the chat, which gets the same short link', async () => {
    await rig.arrives('hkmnp', { preview: JSON.stringify(Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`field${String(i)}`, 'x'.repeat(400)]))) });
    await waitFor(() => rig.says().length === 1);
    expect(rig.says()).toEqual([asked('hkmnp', LINE, 'update_page')]);
  });

  test('with no chat known the agent is still told the answer, on its own line', async () => {
    rmSync(rig.lastChatFile, { force: true });
    await rig.restart();
    await rig.arrives('jkmnp');
    expect((await rig.pageCall('GET', '')).body.approvals).toEqual([expect.objectContaining({ id: 'jkmnp', line: null })]);
    expect(await rig.answer('jkmnp', 'allow')).toBe(200);
    await waitFor(() => rig.raw().includes('Approved: notion.update_page (jkmnp)'));
    expect(rig.raw()).toContain('"line":"metro://agent/agent000001"');
    expect(rig.says()).toEqual([]);
  });
});
