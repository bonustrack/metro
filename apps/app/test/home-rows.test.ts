import { describe, expect, test } from 'bun:test';
import { fileURLToPath } from 'node:url';
import { groupAccounts } from '@metro-labs/client/api/accounts';
import { approvalCard } from '@metro-labs/client/api/approval-card';
import { approvalOf } from '@metro-labs/client/api/approvals';
import type { ClaudeSessionStatus } from '@metro-labs/client/api/claude-box';
import { toMachine } from '@metro-labs/client/api/machine';
import { toModelSettings } from '@metro-labs/client/api/model';
import { approvalAsk, approvalTitle, approvalWhere, namedConnector, othersLine, remoteConnector, ruleLine, toolsSource } from '../src/lib/approval-note.ts';
import { chatsGlance, modelGlance, serverGlance, uptimeGlance, uptimeWords, versionGlance } from '../src/lib/glance.ts';
import { rightNow, runSummary, sinceLabel } from '../src/lib/right-now.ts';

type Activity = NonNullable<ClaudeSessionStatus['activity']>;
type Task = Activity['tasks'][number];

const NOW = 1_800_000_000_000;

const cwd = fileURLToPath(new URL('..', import.meta.url));

const glanceRows = `
import assert from 'node:assert/strict';
import { mock } from 'bun:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
const { groupAccounts } = await import('@metro-labs/client/api/accounts');
const { toMachine } = await import('@metro-labs/client/api/machine');
const { toModelSettings } = await import('@metro-labs/client/api/model');
let rows = [], holds = [], reads = {};
const wrap = ({ children }) => createElement('div', null, children);
const line = (title, parts) => title + ': ' + parts.filter((part) => part !== undefined && part !== null).join(' / ');
const READING = { data: undefined, error: null, isPending: true };
const FAILED = { data: undefined, error: new Error('Failed to reach the agent.'), isPending: false };
const known = (data) => ({ data, error: null, isPending: false });
mock.module('@stage-labs/kit/react-native/column', () => ({ Column: wrap }));
mock.module('@stage-labs/kit/react-native/text', () => ({ Text: wrap }));
mock.module('./src/components/ui/Group.js', () => ({ Group: wrap }));
mock.module('./src/components/ui/Skeleton.js', () => ({ SkeletonText: () => null }));
const pendingItem = (props) => props.value === undefined && props.trailing !== undefined;
mock.module('./src/components/ui/Item.js', () => ({ Item: (props) => { if (pendingItem(props)) holds.push([props.title, props.subtitle, props.subtitlePending]); rows.push(line(props.title, pendingItem(props) ? ['pending'] : [props.value, props.subtitle])); return null; } }));
mock.module('./src/components/ui/Layout.js', () => ({
  Fact: (props) => { rows.push(line(props.label, [props.value, props.detail])); return null; },
  FactSkeleton: (props) => { holds.push([props.label, props.detailText, props.detailSample]); rows.push(line(props.label, ['pending'])); return null; },
}));
mock.module('./src/lib/metro-release.js', () => ({ useMetroRelease: () => reads.release }));
mock.module('./src/lib/outdated-provider.js', () => ({ useOutdatedProvider: () => reads.outdated ?? null, outdatedLine: (info) => 'Update Metro to use ' + info.label + '.' }));
mock.module('./src/lib/model-queries.js', () => ({ useModelQuery: () => reads.model, useOrgModelsQuery: () => reads.org }));
mock.module('./src/lib/queries.js', () => ({ useMachineQuery: () => reads.machine, useModeQuery: () => reads.mode, useLatestUsageQuery: () => reads.usage, useSizeQuery: () => reads.size }));
const { AtAGlance } = await import('./src/components/home/Glance.tsx');
const glance = (groups, more, rail = true) => {
  rows = []; holds = []; reads = more;
  renderToStaticMarkup(createElement(AtAGlance, { project: 'emma', serverId: 'agntEmma001', groups, name: 'Emma', rail }));
  return rows;
};
const TITLES = ['Gateway', 'Metro version', 'Server', 'Up for', 'Channels'];
const loading = { model: READING, mode: READING, machine: READING, usage: READING, size: READING, release: READING, org: READING };
assert.deepEqual(glance(undefined, loading), TITLES.map((title) => title + ': pending'), 'every row holds its place while its read loads');
assert.deepEqual(holds, [['Gateway', undefined, 'Claude subscription · 62% this week'], ['Metro version', undefined, 'Up to date'], ['Server', undefined, 'Zurich · 2 CPUs · 4 GB'], ['Up for', 'Since the last restart', undefined], ['Channels', undefined, 'Telegram bot, WhatsApp']], 'a pending fact keeps a caption known before the data and samples the rest');
assert.deepEqual(glance(undefined, loading, false), TITLES.map((title) => title + ': pending'), 'on a phone too');
assert.deepEqual(holds, [['Gateway', undefined, 'Claude subscription · 62% this week'], ['Metro version', undefined, 'Up to date'], ['Server', undefined, 'Zurich · 2 CPUs · 4 GB'], ['Up for', 'Since the last restart', false], ['Channels', undefined, 'Telegram bot, WhatsApp']], 'a pending row keeps a caption known before the data and samples the rest');
const boxDown = { model: FAILED, mode: FAILED, machine: FAILED, usage: known({}), size: known(null), release: known({ latest: '0.1.0-beta.360' }), org: known({}) };
assert.deepEqual(glance(null, boxDown), TITLES.map((title) => title + ': Unknown'), 'a failed read ends its row on Unknown, never a placeholder left up or Online');
assert.deepEqual(glance(null, boxDown, false), TITLES.map((title) => title + ': Unknown'), 'on a phone too');
const up = { ...boxDown, machine: known(toMachine({ hostname: 'emma', uptimeSeconds: 3 * 86_400, disk: null })) };
assert.deepEqual(glance(groupAccounts({ 'telegram-bot': [{ id: 't1' }] }), up).slice(2), ['Server: Up 3 days', 'Up for: 3 days / Since the last restart', 'Channels: 1 of 1 on / Telegram bot · anyone can write'], 'the rows whose reads answered say what they read');

const answered = { ...up, mode: known({ version: '0.1.0-beta.311' }) };
const version = (release, rail) => glance(undefined, { ...answered, release }, rail)[1];
for (const rail of [true, false]) {
  assert.equal(version(READING, rail), 'Metro version: pending');
  assert.equal(version(known({ latest: '0.1.0-beta.360' }), rail), 'Metro version: beta.311 / Update to beta.360');
  assert.equal(version(FAILED, rail), 'Metro version: beta.311 / Update check failed', 'a failed release check says so, never Up to date');
}

const connections = [{ id: 'c1', provider: 'routeway', label: 'Routeway', subscription: false }];
const ready = toModelSettings({ route: 'c1', model: 'claude-sonnet-5-5', ready: true, reason: null, source: 'agent', connections });
const signedOut = toModelSettings({ route: 'c1', model: 'claude-sonnet-5-5', ready: false, reason: 'Signed out', source: 'agent', connections });
const gateway = (more, rail) => glance(undefined, { ...answered, ...more }, rail)[0];
for (const rail of [true, false]) {
  for (const more of [{ org: READING }, { mode: READING }])
    assert.equal(gateway({ model: known(signedOut), ...more }, rail), 'Gateway: pending', 'a model that is not ready waits for the reads that can say Metro must be updated first');
  assert.equal(gateway({ model: known(signedOut), org: known({}), outdated: { label: 'Routeway' } }, rail), 'Gateway: Update Metro / Update Metro to use Routeway.', 'then says so at once, never Not ready first');
  assert.equal(gateway({ model: known(signedOut), org: known({}) }, rail), 'Gateway: Not ready / Signed out');
  assert.equal(gateway({ model: known(signedOut), org: FAILED }, rail), 'Gateway: Not ready / Signed out', 'a failed organization read never holds the row');
  assert.equal(gateway({ model: known(ready), org: READING }, rail), 'Gateway: claude-sonnet-5-5 / Routeway', 'a ready model never waits for them');
}
`;

function verify(program: string): void {
  const result = Bun.spawnSync([process.execPath, '--eval', program], { cwd, stdout: 'pipe', stderr: 'pipe', timeout: 10_000 });
  expect(result.stderr.toString()).toBe('');
  expect(result.exitCode).toBe(0);
}

const task = (id: string, status: Task['status'], startedAt = NOW - 120_000): Task => ({
  id, kind: 'agent', agent: 'worker', description: `Task ${id}`, status, background: true, startedAt, updatedAt: NOW, endedAt: null, lastTool: null, toolUses: 0, durationMs: 0,
});

const session = (activity: Partial<Activity> | null, over: Partial<ClaudeSessionStatus> = {}): ClaudeSessionStatus => ({
  name: 'metro', running: true, legacyRunner: false, autostart: true, blocked: null, lastStartedAt: null, lastError: null,
  activity: activity === null ? null : { pid: 1, runner: 'sdk', phase: 'working', mainPhase: 'idle', mainStartedAt: null, sessionId: null, updatedAt: NOW, pending: 0, workers: 0, approvals: 0, tools: [], activeTools: [], tasks: [], events: [], lastError: null, ...activity },
  ...over,
});

describe('Right now on Home', () => {
  test('lists the workers at work, newest first, and the one waiting on an approval', () => {
    const view = rightNow(session({
      tasks: [task('a', 'running', NOW - 60_000), task('b', 'running', NOW - 120_000), task('c', 'completed')],
      events: [{ at: NOW - 30_000, kind: 'approval_waiting', tool: 'mcp__metro__send', taskId: 'b' }],
    }), NOW);
    expect(view.helpers.map((row) => [row.title, row.subtitle, row.dot])).toEqual([
      ['Task a', 'Worker', 'success'],
      ['Task b', 'Worker, waiting for you', 'white'],
    ]);
    expect(sinceLabel(view.helpers[0]?.since ?? null, NOW)).toBe('1 min');
  });

  test('the Run page sums it up in words', () => {
    const busy = session({
      mainPhase: 'approval',
      approvals: 1,
      tasks: [task('a', 'running'), task('b', 'running'), task('c', 'running'), task('d', 'completed')],
      events: [{ at: NOW - 30_000, kind: 'approval_waiting', tool: 'mcp__metro__send', taskId: 'c' }],
    });
    expect(runSummary(rightNow(busy, NOW))).toBe('Working on 2 tasks. Waiting for you on 1.');
    expect(runSummary(rightNow(session({ mainPhase: 'working' }), NOW))).toBe('Working on 1 task.');
    expect(runSummary(rightNow(session({ mainPhase: 'idle' }), NOW))).toBe('Waiting for messages.');
    expect(runSummary(rightNow(session(null, { running: false, blocked: 'No model yet' }), NOW))).toBe('Not running.');
  });

  test('without a live Agent SDK report it only says the session runs, or why not', () => {
    expect(rightNow(session(null), NOW).main).toMatchObject({ title: 'Running', subtitle: 'Main thread' });
    expect(rightNow(session(null, { running: false, blocked: 'No model yet' }), NOW).main).toMatchObject({ title: 'Not running', subtitle: 'No model yet', dot: 'danger' });
    expect(rightNow(session({ mainPhase: 'working', updatedAt: NOW - 10 * 60_000 }), NOW).live).toBe(false);
  });
});

describe('At a glance on Home', () => {
  const routed = (usage: unknown, ready = true): ReturnType<typeof toModelSettings> => toModelSettings({
    route: 'c1', model: 'claude-sonnet-5-5', ready, reason: ready ? null : 'Signed out', source: 'agent', usage,
    connections: [{ id: 'c1', provider: 'anthropic', label: 'Claude subscription', subscription: true }],
  });

  test('the model shows its name, then its use this week, else its fullest window, else nothing', () => {
    const at = new Date(NOW).toISOString();
    const week = { c1: { at, windows: [{ label: '5-hour', used: 0.2 }, { label: 'Weekly', used: 0.62 }] } };
    expect(modelGlance(routed(week), NOW)).toEqual({ subtitle: 'Claude subscription · 62% this week', value: 'claude-sonnet-5-5' });
    expect(modelGlance(routed({ c1: { at, windows: [{ label: '5-hour', used: 0.2 }] } }), NOW).subtitle).toBe('Claude subscription · 20% used');
    expect(modelGlance(routed({}), NOW)).toEqual({ subtitle: 'Claude subscription', value: 'claude-sonnet-5-5' });
    expect(modelGlance(routed({}, false), NOW)).toEqual({ subtitle: 'Signed out', value: 'Not ready', tone: 'danger' });
  });

  test('chats count the ones switched on and say when anyone can write', () => {
    expect(chatsGlance(groupAccounts({ threema: [{ id: 'o1', allowlist: ['ECHOECHO'] }], whatsapp: [{ id: 'w1', enabled: false, allowlist: ['1'] }] }))).toEqual({ subtitle: 'Threema, WhatsApp', value: '1 of 2 on' });
    expect(chatsGlance(groupAccounts({ 'telegram-bot': [{ id: 't1' }] })).subtitle).toBe('Telegram bot · anyone can write');
    expect(chatsGlance([])).toEqual({ subtitle: 'No chat yet', value: null });
  });

  test('the server is all good until a reading passes 90%', () => {
    const machine = toMachine({ hostname: 'emma', uptimeSeconds: 3 * 86_400 + 60, disk: { path: '/', totalBytes: 100, freeBytes: 50 } });
    expect(serverGlance(machine, { cpu: 12, memory: 40, disk: null })).toEqual({ subtitle: 'Up 3 days', value: 'All good', tone: 'success' });
    expect(serverGlance(machine, { cpu: 12, memory: 94, disk: 30 })).toEqual({ subtitle: 'Up 3 days', value: 'Memory 94%', tone: 'danger' });
    expect(serverGlance(undefined, undefined)).toEqual({ subtitle: 'Online', value: null });
    expect([uptimeWords(30), uptimeWords(20 * 60), uptimeWords(5 * 3_600), uptimeWords(86_400)]).toEqual(['1 min', '20 min', '5 h', '1 day']);
  });

  test('the server line shows where it runs and how big it is when known', () => {
    const machine = toMachine({ hostname: 'emma', uptimeSeconds: 3 * 86_400, disk: null });
    expect(serverGlance(machine, { cpu: 12, memory: 40, disk: 20 }, 'Zurich · 2 CPUs · 8 GB')).toEqual({ subtitle: 'Zurich · 2 CPUs · 8 GB', value: 'All good', tone: 'success' });
    expect(uptimeGlance(machine)).toEqual({ subtitle: 'Since the last restart', value: '3 days' });
    expect(uptimeGlance(undefined)).toBeUndefined();
  });

  test('each fact holds its place while its read loads and says Unknown when the read failed, the channels included', () => {
    verify(glanceRows);
  });

  test('the Metro version says when an update is ready', () => {
    expect(versionGlance('0.1.0-beta.311', '0.1.0-beta.312')).toEqual({ subtitle: 'Update to beta.312', value: 'beta.311' });
    expect(versionGlance('0.1.0-beta.312', '0.1.0-beta.312')).toEqual({ subtitle: 'Up to date', value: 'beta.312' });
    expect(versionGlance(null, '0.1.0-beta.312')).toBeUndefined();
  });
});

describe('the note under an approval card', () => {
  const groups = groupAccounts({ threema: [{ id: 'o1', policy: { write: 'ask' } }], 'telegram-bot': [{ id: 't1', allowlist: ['1', '2'], approvers: ['2'] }] });
  const tools = { threema: [{ name: 'send', group: 'write' as const }, { name: 'read', group: 'read' as const }] };

  test('names the channel rule that asked, only when it really is Asks first', () => {
    const send = approvalOf({ id: 'abcde', tool: 'mcp__metro__send', preview: '{"line":"metro://threema/o1/ECHOECHO","text":"Hi"}', line: 'metro://telegram-bot/t1/2' });
    const read = approvalOf({ id: 'bcdef', tool: 'mcp__metro__read', preview: '{"line":"metro://threema/o1/ECHOECHO"}', line: '' });
    if (send === null || read === null) throw new Error('not an approval');
    expect(ruleLine(approvalCard(send), send.tool, groups, tools)).toBe('Threema asks first.');
    expect(ruleLine(approvalCard(read), read.tool, groups, tools)).toBeNull();
  });

  test('names the rule for a call on the whole station and for a connector', () => {
    const group = approvalOf({ id: 'cdefg', tool: 'mcp__metro__create_group', preview: '{"station":"threema","name":"Team"}', line: '' });
    const server = approvalOf({ id: 'defgh', tool: 'granola.list_meetings', preview: '{"limit":5}', line: '' });
    const plugin = approvalOf({ id: 'efghi', tool: 'mcp__plugin_metro_notion__notion-search', preview: '{"query":"x"}', line: '' });
    if (group === null || server === null || plugin === null) throw new Error('not an approval');
    expect(ruleLine(approvalCard(group), group.tool, groups, tools)).toBe('Threema asks first.');
    expect(ruleLine(approvalCard(group), group.tool, [], tools)).toBeNull();
    expect(ruleLine(approvalCard(server), server.tool, groups, tools)).toBe('Granola asks first.');
    expect(ruleLine(approvalCard(plugin), plugin.tool, groups, tools)).toBe('Notion asks first.');
  });

  test('a connector approval names the connector of that key, never the key once it is known', () => {
    const draft = approvalOf({ id: 'fghij', tool: 'gmail-fabien-bonustrack-co.create_draft', preview: '{"to":"wan@mcigroup.ch"}', line: '' });
    if (draft === null) throw new Error('not an approval');
    const card = approvalCard(draft);
    const gmail = { id: 'conn0000002', name: 'Gmail fabien@bonustrack.co', url: 'https://mcp.gmail.piston.box/', agents: [{ id: 'agntEmma001' }] };
    const list = (connectors: (typeof gmail)[]) => ({ data: { connectors }, error: null });
    expect(namedConnector('gmail-fabien-bonustrack-co', 'agntEmma001', { data: undefined, error: null })).toBeUndefined();
    expect(namedConnector('gmail-fabien-bonustrack-co', 'agntEmma001', { data: undefined, error: new Error('Failed to reach Metro.') })).toBeNull();
    expect(namedConnector('gmail-fabien-bonustrack-co', 'agntEmma001', list([gmail]))).toEqual({ name: 'Gmail fabien@bonustrack.co', url: 'https://mcp.gmail.piston.box/', id: 'conn0000002', verifiedAt: null });
    expect(namedConnector('gmail-fabien-bonustrack-co', 'agntEmma001', list([{ ...gmail, verifiedAt: '2026-11-01T00:00:00.000Z' }]))?.verifiedAt).toBe('2026-11-01T00:00:00.000Z');
    expect(namedConnector('gmail-fabien-bonustrack-co', 'agntLisa001', list([gmail]))).toBeNull();
    expect(namedConnector('gmail-fabien-bonustrack-co', null, list([gmail]))).toBeNull();
    const named = { name: 'Gmail fabien@bonustrack.co', url: '' };
    expect([approvalWhere(card, [], named), ruleLine(card, draft.tool, [], {}, named)]).toEqual(['Gmail fabien@bonustrack.co', 'Gmail fabien@bonustrack.co asks first.']);
    expect([approvalWhere(card, [], null), ruleLine(card, draft.tool, [], {}, null)]).toEqual(['gmail-fabien-bonustrack-co', 'Gmail-fabien-bonustrack-co asks first.']);
  });

  test('the agents list names the connector of a waiting approval, and waits for the name rather than show the key', () => {
    const draft = approvalOf({ id: 'fghij', tool: 'gmail-fabien-bonustrack-co.create_draft', preview: '{"to":"wan@mcigroup.ch"}', line: '' });
    const send = approvalOf({ id: 'ghijk', tool: 'mcp__metro__send', preview: '{"line":"metro://threema/o1/ECHOECHO","text":"Hi"}', line: '' });
    if (draft === null || send === null) throw new Error('not an approval');
    const gmail = { id: 'conn0000002', name: 'Gmail fabien@bonustrack.co', url: 'https://mcp.gmail.piston.box/', agents: [{ id: 'agntEmma001' }] };
    const loaded = { data: { connectors: [gmail] }, error: null };
    const card = approvalCard(draft);
    const named = namedConnector('gmail-fabien-bonustrack-co', 'agntEmma001', loaded);
    expect(approvalAsk(card, undefined, 'Create draft')).toBeUndefined();
    expect(approvalAsk(card, named, undefined)).toBeUndefined();
    expect(approvalAsk(card, named, 'Write a draft')).toBe('approve Write a draft on Gmail fabien@bonustrack.co');
    expect(approvalAsk(card, null, 'Create draft')).toBe('approve Create draft on gmail-fabien-bonustrack-co');
    expect(approvalAsk(approvalCard(send), undefined, undefined)).toBe('send a message');
  });

  test('a connector approval is titled by the tool title the connector gives, with a placeholder while the tools load', () => {
    const draft = approvalOf({ id: 'fghij', tool: 'gmail-fabien-bonustrack-co.draft', preview: '{"to":"wan@mcigroup.ch"}', line: '' });
    const send = approvalOf({ id: 'ghijk', tool: 'mcp__metro__send', preview: '{"line":"metro://threema/o1/ECHOECHO","text":"Hi"}', line: '' });
    if (draft === null || send === null) throw new Error('not an approval');
    const card = approvalCard(draft);
    expect([card.title, card.connectorTool, approvalCard(send).connectorTool]).toEqual(['Draft', 'draft', null]);
    const gmail = { name: 'Gmail', url: '', id: 'conn0000002', verifiedAt: '2026-11-01T00:00:00.000Z' };
    expect(toolsSource(card, undefined)).toBeUndefined();
    expect(toolsSource(card, null)).toBeNull();
    expect(toolsSource(card, { name: 'Gmail', url: '' })).toBeNull();
    expect(toolsSource(card, gmail)).toEqual({ id: 'conn0000002', verifiedAt: '2026-11-01T00:00:00.000Z' });
    expect(toolsSource(approvalCard(send), gmail)).toBeNull();
    const source = { id: 'conn0000002', verifiedAt: null };
    const tools = (list: { name: string; title: string }[]) => ({ data: list, error: null });
    expect(approvalTitle(card, undefined, tools([]))).toBeUndefined();
    expect(approvalTitle(card, source, { data: undefined, error: null })).toBeUndefined();
    expect(approvalTitle(card, source, tools([{ name: 'send', title: 'Send mail' }, { name: 'draft', title: 'Create draft' }]))).toBe('Create draft');
    expect(approvalTitle(card, source, { data: undefined, error: new Error('Failed to reach Metro.') })).toBe('Draft');
    expect(approvalTitle(card, source, tools([{ name: 'send', title: 'Send mail' }]))).toBe('Draft');
    expect(approvalTitle(card, source, tools([{ name: 'draft', title: 'draft' }]))).toBe('Draft');
    expect(approvalTitle(card, source, tools([{ name: 'draft', title: '  ' }]))).toBe('Draft');
    expect(approvalTitle(card, null, undefined)).toBe('Draft');
    expect(approvalTitle(approvalCard(send), null, undefined)).toBe('Send a message');
  });

  test('an approval of an agent without a server finds its connector by the id it carries', () => {
    const approval = approvalOf({ id: 'fghij', tool: 'notion.create_page', preview: '{}', line: '' });
    if (approval === null) throw new Error('not an approval');
    const found = { approval, connector: 'conn0000001', connectorName: 'Notion', connectorUrl: null };
    expect(remoteConnector(found)).toEqual({ name: 'Notion', url: '', id: 'conn0000001', verifiedAt: null });
    expect(remoteConnector({ ...found, connectorName: null })).toBeNull();
    expect(toolsSource(approvalCard(approval), remoteConnector(found))).toEqual({ id: 'conn0000001', verifiedAt: null });
  });

  test('says who else can answer in the chat, by name when every name is known', () => {
    expect(othersLine(['2'], [{ id: '2', name: 'Silvan' }])).toBe('Silvan can answer too.');
    expect(othersLine(['1', '2', '3', '4'], ['1', '2', '3', '4'].map((id) => ({ id, name: `P${id}` })))).toBe('P1, P2 and 2 others can answer too.');
    expect(othersLine(['1', '2'], [{ id: '1', name: 'Less' }])).toBe('2 people can answer in the chat too.');
    expect(othersLine([], [])).toBeNull();
  });
});
